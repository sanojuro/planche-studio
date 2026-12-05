import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getApiKey, MISSING_KEY_MSG } from "../../../../lib/apiKey";
import { KIE_IMAGE_MODELS as IMAGE_MODELS, VIDEO_MODELS, SPEECH_MODELS, MUSIC_MODELS, buildRequest } from "../../../../lib/models";
import { buildInitialNodeStates, advanceRow, buildNodeOpts, mergeRowVariables, expandRowsWithLoop } from "../../../../lib/workflowEngine";

const CREATE_TASK_URL = "https://api.kie.ai/api/v1/jobs/createTask";
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const SUPABASE_ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";

const CATALOGS = { image: IMAGE_MODELS, video: VIDEO_MODELS, speech: SPEECH_MODELS, music: MUSIC_MODELS, merge: IMAGE_MODELS };

function newId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

async function getUserId(req) {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token || !SUPABASE_URL || !SUPABASE_ANON) return null;
  const sb = createClient(SUPABASE_URL, SUPABASE_ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data?.user) return null;
  return data.user.id;
}

function getSupabaseAdmin() {
  if (!SUPABASE_URL || !SUPABASE_ANON) return null;
  return createClient(SUPABASE_URL, SUPABASE_ANON);
}

// Crée la tâche kie.ai pour UN nœud d'UNE ligne, avec un callBackUrl qui
// s'auto-décrit (run/row/node) — c'est kie.ai lui-même qui rappellera cette
// adresse à la fin, pas notre propre serveur qui reste éveillé à attendre
// (voir docs.kie.ai : `callBackUrl` évite le polling, seule option qui
// survit à la fermeture de l'onglet sans qu'un cron tourne en continu).
async function startNode(apiKey, node, edges, nodeStates, rowValue, variables, origin, runId, rowIndex) {
  const catalog = CATALOGS[node.type];
  const model = (node.data?.modelId && catalog.find((m) => m.id === node.data.modelId)) || catalog?.[0];
  if (!model) return { error: `Modèle introuvable pour le nœud ${node.type}.` };

  const opts = buildNodeOpts(node, edges, nodeStates, rowValue, variables);
  const built = buildRequest(model, opts);
  const callBackUrl = `${origin}/api/workflow/callback?run=${encodeURIComponent(runId)}&row=${rowIndex}&node=${encodeURIComponent(node.id)}`;

  try {
    const res = await fetch(CREATE_TASK_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ...built, callBackUrl }),
    });
    const json = await res.json();
    if (json.code === 200 && json.data?.taskId) {
      return { taskId: json.data.taskId, modelId: built.model, modelName: model.name };
    }
    return { error: json.msg || `Erreur kie.ai (code ${json.code})` };
  } catch (e) {
    return { error: e.message || "Erreur réseau vers kie.ai" };
  }
}

export async function POST(req) {
  const apiKey = getApiKey(req);
  if (!apiKey) return NextResponse.json({ error: MISSING_KEY_MSG }, { status: 401 });

  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Connecte-toi d'abord à ton compte." }, { status: 401 });

  const sb = getSupabaseAdmin();
  if (!sb) return NextResponse.json({ error: "Supabase non configuré côté serveur." }, { status: 500 });

  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Requête invalide." }, { status: 400 });
  }

  const { graph, workflowId, previewOnly } = body || {};
  const nodes = graph?.nodes || [];
  const edges = graph?.edges || [];
  const variables = graph?.variables || [];

  const source = nodes.find((n) => n.type === "source");
  const lines = (source?.data?.text || "").split("\n").map((l) => l.trim()).filter(Boolean);
  if (!source || lines.length === 0) {
    return NextResponse.json({ error: "Le workflow a besoin d'un nœud Entrée avec au moins une ligne." }, { status: 400 });
  }
  if (!nodes.some((n) => n.type === "output")) {
    return NextResponse.json({ error: "Le workflow a besoin d'un nœud Sortie pour ranger le résultat." }, { status: 400 });
  }

  // Colonnes CSV importées au-delà de la première (voir SourceNode.js) :
  // une par ligne, deviennent des variables `{nomDeColonne}` propres à
  // CETTE ligne précise. Puis, s'il y a un nœud Boucle/Multiplie dans le
  // graphe, chaque ligne est démultipliée par ses variantes (une par
  // valeur de `{style}` ou équivalent) — voir expandRowsWithLoop.
  let baseRows = lines.map((value, i) => ({ value, variables: source.data?.rowVariables?.[i] || [] }));
  baseRows = expandRowsWithLoop(baseRows, nodes);
  // Mode Aperçu : ne garde que la première ligne obtenue après expansion,
  // pour valider le pipeline (et ses variantes) sans lancer tout le batch.
  if (previewOnly) baseRows = baseRows.slice(0, 1);

  const runId = newId("run");
  const origin = new URL(req.url).origin;

  // Chaque ligne démarre indépendamment — Entrée/Image de référence déjà
  // résolus (buildInitialNodeStates), puis on avance une première fois pour
  // trouver ce qui peut déjà démarrer une vraie tâche kie.ai.
  const rowsState = [];
  for (const row of baseRows) {
    const rowVariables = mergeRowVariables(variables, row.variables);
    const nodeStates = buildInitialNodeStates(nodes, row.value);
    const ready = advanceRow(nodes, edges, nodeStates, row.value, rowVariables);
    for (const nodeId of ready) {
      const node = nodes.find((n) => n.id === nodeId);
      const result = await startNode(apiKey, node, edges, nodeStates, row.value, rowVariables, origin, runId, rowsState.length);
      nodeStates[nodeId] = result.taskId
        ? { status: "running", taskId: result.taskId, modelId: result.modelId, modelName: result.modelName }
        : { status: "fail", error: result.error };
    }
    rowsState.push({ value: row.value, variables: row.variables, variantLabel: row.variantLabel, nodeStates, status: "running" });
  }

  const { error } = await sb.rpc("create_workflow_run", {
    p_id: runId,
    p_user_id: userId,
    p_workflow_id: workflowId || "",
    p_graph: { nodes, edges, variables },
    p_rows: rowsState,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ runId });
}
