import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { KIE_IMAGE_MODELS as IMAGE_MODELS, VIDEO_MODELS, SPEECH_MODELS, MUSIC_MODELS, buildRequest } from "../../../../lib/models";
import { advanceRow, buildNodeOpts, extractResultUrls, mergeRowVariables } from "../../../../lib/workflowEngine";

const RECORD_INFO_URL = "https://api.kie.ai/api/v1/jobs/recordInfo";
const CREATE_TASK_URL = "https://api.kie.ai/api/v1/jobs/createTask";
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const SUPABASE_ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
const CATALOGS = { image: IMAGE_MODELS, video: VIDEO_MODELS, speech: SPEECH_MODELS, music: MUSIC_MODELS, merge: IMAGE_MODELS };

function newId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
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

// Filet de sécurité, PAS le chemin principal (les webhooks kie.ai le sont) :
// reconcile les tâches dont le callback se serait perdu (réseau, kie.ai en
// incident). Appelée par un Cron Vercel basse fréquence — 1×/jour suffit
// (vercel.json), compatible plan Hobby, puisque ce n'est qu'un rattrapage.
export async function GET(req) {
  // Vercel signe ses propres appels Cron avec ce header ; un appel externe
  // sans lui est ignoré plutôt que de laisser n'importe qui déclencher des
  // rappels kie.ai pour tous les comptes.
  const authHeader = req.headers.get("authorization") || "";
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const sb = createClient(SUPABASE_URL, SUPABASE_ANON);
  const cutoff = new Date(Date.now() - 20 * 60 * 1000).toISOString();
  const { data: stuckRuns, error: listError } = await sb.rpc("list_stuck_workflow_runs", { p_cutoff: cutoff });
  if (listError) {
    console.error("workflow sweep — list_stuck_workflow_runs:", listError.message);
    return NextResponse.json({ ok: false, error: listError.message }, { status: 500 });
  }

  let reconciled = 0;
  for (const run of stuckRuns || []) {
    const { data: apiKey } = await sb.rpc("get_kie_api_key", { p_user_id: run.user_id });
    if (!apiKey) continue;
    const nodes = run.graph?.nodes || [];
    const edges = run.graph?.edges || [];
    const graphVariables = run.graph?.variables || [];
    const origin = new URL(req.url).origin;
    let touched = false;

    for (let rowIndex = 0; rowIndex < (run.rows || []).length; rowIndex++) {
      const row = run.rows[rowIndex];
      if (row.status !== "running") continue;
      const variables = mergeRowVariables(graphVariables, row.variables);
      for (const node of nodes) {
        const state = row.nodeStates?.[node.id];
        if (state?.status !== "running" || !state.taskId) continue;
        let recordJson;
        try {
          const res = await fetch(`${RECORD_INFO_URL}?taskId=${encodeURIComponent(state.taskId)}`, {
            headers: { Authorization: `Bearer ${apiKey}` },
            cache: "no-store",
          });
          recordJson = await res.json();
        } catch {
          continue;
        }
        const d = recordJson?.data || {};
        if (d.state === "success") {
          const urls = extractResultUrls(d.resultJson);
          row.nodeStates[node.id] = { ...state, status: "success", resultUrl: urls[0], resultUrls: urls };
          touched = true;
        } else if (d.state === "fail") {
          row.nodeStates[node.id] = { ...state, status: "fail", error: d.failMsg || "Échec kie.ai" };
          touched = true;
        }
      }
      if (touched) {
        const outputsBefore = new Set(nodes.filter((n) => n.type === "output" && row.nodeStates[n.id]?.status === "success").map((n) => n.id));
        const ready = advanceRow(nodes, edges, row.nodeStates, row.value, variables);
        for (const readyId of ready) {
          const readyNode = nodes.find((n) => n.id === readyId);
          const result = await startNode(apiKey, readyNode, edges, row.nodeStates, row.value, variables, origin, run.id, rowIndex);
          row.nodeStates[readyId] = result.taskId
            ? { status: "running", taskId: result.taskId, modelId: result.modelId, modelName: result.modelName }
            : { status: "fail", error: result.error };
        }
        for (const outNode of nodes.filter((n) => n.type === "output")) {
          if (outputsBefore.has(outNode.id) || row.nodeStates[outNode.id]?.status !== "success") continue;
          for (const item of row.nodeStates[outNode.id].items || []) {
            const genId = newId("wfgen");
            await sb.rpc("insert_workflow_generation", {
              p_user_id: run.user_id,
              p_id: genId,
              p_type: item.kind || "image",
              p_prompt: `Workflow — ${row.value}`,
              p_model_name: "",
              p_model_id: "",
              p_urls: [item.url],
            });
            if (outNode.data?.folderId) {
              await sb.rpc("assign_generation_to_folder", { p_user_id: run.user_id, p_item_id: genId, p_folder_id: outNode.data.folderId });
            }
            item.id = genId;
          }
        }
        const allTerminal = nodes.every((n) => ["success", "fail", "skipped"].includes(row.nodeStates[n.id]?.status));
        row.status = allTerminal ? (nodes.some((n) => row.nodeStates[n.id]?.status === "fail") ? "failed" : "done") : "running";
      }
    }

    if (touched) {
      reconciled += 1;
      const runDone = run.rows.every((r) => r.status !== "running");
      await sb.rpc("update_workflow_run", { p_id: run.id, p_rows: run.rows, p_status: runDone ? "done" : "running" });
    }
  }

  return NextResponse.json({ ok: true, checked: stuckRuns?.length || 0, reconciled });
}
