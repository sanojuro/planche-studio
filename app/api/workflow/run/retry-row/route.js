import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getApiKey, MISSING_KEY_MSG } from "../../../../../lib/apiKey";
import { KIE_IMAGE_MODELS as IMAGE_MODELS, VIDEO_MODELS, SPEECH_MODELS, MUSIC_MODELS, buildRequest } from "../../../../../lib/models";
import { buildInitialNodeStates, advanceRow, buildNodeOpts, mergeRowVariables } from "../../../../../lib/workflowEngine";

const CREATE_TASK_URL = "https://api.kie.ai/api/v1/jobs/createTask";
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const SUPABASE_ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
const CATALOGS = { image: IMAGE_MODELS, video: VIDEO_MODELS, speech: SPEECH_MODELS, music: MUSIC_MODELS, merge: IMAGE_MODELS };

async function getUserId(req) {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  const sb = createClient(SUPABASE_URL, SUPABASE_ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data?.user) return null;
  return data.user.id;
}

async function startNode(apiKey, node, edges, nodeStates, rowValue, variables, origin, runId, rowIndex) {
  const catalog = CATALOGS[node.type];
  const model = (node.data?.modelId && catalog.find((m) => m.id === node.data.modelId)) || catalog?.[0];
  if (!model) return { error: `Modèle introuvable pour le nœud ${node.type}.` };
  const built = buildRequest(model, buildNodeOpts(node, edges, nodeStates, rowValue, variables));
  const callBackUrl = `${origin}/api/workflow/callback?run=${encodeURIComponent(runId)}&row=${rowIndex}&node=${encodeURIComponent(node.id)}`;
  try {
    const res = await fetch(CREATE_TASK_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ...built, callBackUrl }),
    });
    const json = await res.json();
    if (json.code === 200 && json.data?.taskId) return { taskId: json.data.taskId, modelId: built.model, modelName: model.name };
    return { error: json.msg || `Erreur kie.ai (code ${json.code})` };
  } catch (e) {
    return { error: e.message || "Erreur réseau vers kie.ai" };
  }
}

// Relance UNE ligne d'un run déjà terminé (échouée, ou même réussie si on
// veut la refaire) sans reprendre tout le batch — "Retry sélectif". Repart
// de zéro pour cette ligne uniquement : les autres lignes du run ne sont pas
// touchées, celle-ci a son état entièrement réinitialisé.
export async function POST(req) {
  const apiKey = getApiKey(req);
  if (!apiKey) return NextResponse.json({ error: MISSING_KEY_MSG }, { status: 401 });

  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Connecte-toi d'abord à ton compte." }, { status: 401 });

  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Requête invalide." }, { status: 400 });
  }
  const { runId, rowIndex } = body || {};

  const sb = createClient(SUPABASE_URL, SUPABASE_ANON);
  const { data: runs } = await sb.rpc("get_workflow_run", { p_id: runId });
  const run = runs?.[0];
  if (!run || run.user_id !== userId) return NextResponse.json({ error: "Run introuvable." }, { status: 404 });

  const rows = run.rows || [];
  const row = rows[rowIndex];
  if (!row) return NextResponse.json({ error: "Ligne introuvable." }, { status: 404 });

  const nodes = run.graph?.nodes || [];
  const edges = run.graph?.edges || [];
  const variables = mergeRowVariables(run.graph?.variables || [], row.variables);
  const origin = new URL(req.url).origin;

  const nodeStates = buildInitialNodeStates(nodes, row.value);
  const ready = advanceRow(nodes, edges, nodeStates, row.value, variables);
  for (const nodeId of ready) {
    const node = nodes.find((n) => n.id === nodeId);
    const result = await startNode(apiKey, node, edges, nodeStates, row.value, variables, origin, runId, rowIndex);
    nodeStates[nodeId] = result.taskId
      ? { status: "running", taskId: result.taskId, modelId: result.modelId, modelName: result.modelName }
      : { status: "fail", error: result.error };
  }
  rows[rowIndex] = { value: row.value, variables: row.variables, variantLabel: row.variantLabel, nodeStates, status: "running" };

  await sb.rpc("update_workflow_run", { p_id: runId, p_rows: rows, p_status: "running" });

  return NextResponse.json({ ok: true });
}
