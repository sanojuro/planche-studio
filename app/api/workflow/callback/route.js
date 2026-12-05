import { NextResponse } from "next/server";
import crypto from "crypto";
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

function getSupabaseAdmin() {
  if (!SUPABASE_URL || !SUPABASE_ANON) return null;
  return createClient(SUPABASE_URL, SUPABASE_ANON);
}

// Signature HMAC-SHA256 documentée par kie.ai (docs.kie.ai/common-api/
// webhook-verification) : base64(HMAC-SHA256(taskId + "." + timestamp,
// webhookHmacKey)) — comparaison à temps constant, même raison que
// app/api/access/route.js (deviner un caractère à la fois via la durée).
//
// La clé n'est PLUS une seule variable d'environnement globale : chaque
// utilisateur Planche a son propre compte kie.ai, donc son propre
// webhookHmacKey (généré sur SA page Settings à lui) — une clé partagée
// aurait vérifié les callbacks du mauvais compte pour tout le monde sauf
// son propriétaire. Elle est donc lue par utilisateur (voir plus bas,
// `get_webhook_hmac_key`) — et reste optionnelle : si l'utilisateur ne l'a
// pas configurée, on saute la vérification plutôt que de bloquer
// Workflows pour lui, et on s'appuie sur la correspondance de taskId
// ci-dessous comme protection de base.
function verifySignature(taskId, timestamp, signature, key) {
  if (!key || !taskId || !timestamp || !signature) return false;
  const expected = crypto.createHmac("sha256", key).update(`${taskId}.${timestamp}`).digest("base64");
  try {
    const a = Buffer.from(expected);
    const b = Buffer.from(signature);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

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

// Point d'arrivée des webhooks kie.ai — jamais appelé par le navigateur.
// Toujours répondre 200 une fois le signal reçu et compris : un code
// d'erreur pousserait kie.ai à réessayer indéfiniment le même callback.
export async function POST(req) {
  const url = new URL(req.url);
  const runId = url.searchParams.get("run");
  const rowIndex = Number(url.searchParams.get("row"));
  const nodeId = url.searchParams.get("node");

  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid body" }, { status: 200 });
  }
  const taskId = body?.taskId || body?.data?.task_id;

  if (!runId || !Number.isInteger(rowIndex) || !nodeId || !taskId) {
    return NextResponse.json({ ok: false, error: "missing params" }, { status: 200 });
  }

  const sb = getSupabaseAdmin();
  if (!sb) return NextResponse.json({ ok: false }, { status: 200 });

  const { data: runs, error: runError } = await sb.rpc("get_workflow_run", { p_id: runId });
  if (runError) console.error("workflow callback — get_workflow_run:", runError.message);
  const run = runs?.[0];
  if (!run || run.status !== "running") return NextResponse.json({ ok: true }, { status: 200 });

  // Vérifie avec LA clé de CE compte, pas une clé globale (voir le
  // commentaire au-dessus de verifySignature) — sautée si l'utilisateur n'a
  // configuré aucune clé.
  const { data: webhookKey } = await sb.rpc("get_webhook_hmac_key", { p_user_id: run.user_id });
  if (webhookKey) {
    const signature = req.headers.get("x-webhook-signature") || "";
    const timestamp = req.headers.get("x-webhook-timestamp") || "";
    if (!verifySignature(taskId, timestamp, signature, webhookKey)) {
      // Signature absente/fausse : on ignore silencieusement plutôt que de
      // révéler pourquoi (même esprit que app/api/access — un message
      // précis aiderait quelqu'un à deviner ce qu'il manque).
      return NextResponse.json({ ok: false }, { status: 200 });
    }
  }

  const rows = run.rows || [];
  const row = rows[rowIndex];
  const nodeState = row?.nodeStates?.[nodeId];
  // Le taskId DOIT correspondre à celui qu'on a nous-mêmes enregistré pour
  // ce run/ligne/nœud — une signature valide prouve que le callback vient
  // de kie.ai pour CE taskId précis, pas qu'il a le droit de modifier CE run
  // (un run/row/node forgé désignerait un taskId qu'on n'a jamais posé ici).
  if (!row || !nodeState || nodeState.taskId !== taskId) {
    return NextResponse.json({ ok: true }, { status: 200 });
  }

  const graph = run.graph || {};
  const nodes = graph.nodes || [];
  const edges = graph.edges || [];
  // Variables propres à CETTE ligne (import CSV ou variante Loop/Multiply,
  // voir app/api/workflow/run) fusionnées par-dessus les globales du graphe.
  const variables = mergeRowVariables(graph.variables || [], row.variables);

  // La clé kie.ai du propriétaire n'est pas stockée dans le run (elle a déjà
  // servi à créer la tâche) — on la relit sur son compte, une seule fois,
  // pour le recordInfo ci-dessous ET pour d'éventuelles tâches enchaînées.
  // Aucune session ici (appel webhook) : passe par une RPC security definer,
  // pas par la RLS habituelle (qui bloquerait, faute d'auth.uid()).
  const { data: apiKey } = await sb.rpc("get_kie_api_key", { p_user_id: run.user_id });
  const origin = url.origin;

  // Le webhook lui-même est minimal (voir docs.kie.ai) : un seul appel
  // recordInfo pour le résultat complet, exactement comme le fait déjà
  // /api/task pour le polling classique.
  let recordJson;
  try {
    const res = await fetch(`${RECORD_INFO_URL}?taskId=${encodeURIComponent(taskId)}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      cache: "no-store",
    });
    recordJson = await res.json();
  } catch (e) {
    recordJson = { code: 500, msg: e.message };
  }

  const d = recordJson?.data || {};
  const state = d.state || "fail";
  if (state === "success") {
    const urls = extractResultUrls(d.resultJson);
    row.nodeStates[nodeId] = { ...nodeState, status: "success", resultUrl: urls[0], resultUrls: urls };
  } else if (state === "fail") {
    row.nodeStates[nodeId] = { ...nodeState, status: "fail", error: d.failMsg || recordJson?.msg || "Échec kie.ai" };
  } else {
    // « waiting »/« queuing »/« generating » : kie.ai rappellera à la vraie
    // fin, ce callback ne devrait normalement arriver qu'au dernier état —
    // on ne touche à rien plutôt que de figer un état intermédiaire.
    return NextResponse.json({ ok: true }, { status: 200 });
  }

  // Avance la ligne : démarre les nœuds désormais prêts (webhook en
  // cascade), et détecte les nœuds Sortie qui viennent tout juste de
  // réussir pour les ranger dans l'historique/Dossier.
  const outputsBefore = new Set(nodes.filter((n) => n.type === "output" && row.nodeStates[n.id]?.status === "success").map((n) => n.id));
  const ready = advanceRow(nodes, edges, row.nodeStates, row.value, variables);
  for (const readyId of ready) {
    const readyNode = nodes.find((n) => n.id === readyId);
    const result = await startNode(apiKey, readyNode, edges, row.nodeStates, row.value, variables, origin, runId, rowIndex);
    row.nodeStates[readyId] = result.taskId
      ? { status: "running", taskId: result.taskId, modelId: result.modelId, modelName: result.modelName }
      : { status: "fail", error: result.error };
  }

  // Un nœud Sortie qui vient de passer à success (pas déjà comptabilisé) :
  // range chaque URL dans l'historique Planche, et dans le Dossier choisi
  // s'il y en a un.
  for (const outNode of nodes.filter((n) => n.type === "output")) {
    if (outputsBefore.has(outNode.id)) continue;
    if (row.nodeStates[outNode.id]?.status !== "success") continue;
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
        await sb.rpc("assign_generation_to_folder", {
          p_user_id: run.user_id,
          p_item_id: genId,
          p_folder_id: outNode.data.folderId,
        });
      }
      // Renvoyé au client via update_workflow_run ci-dessous : la galerie du
      // panneau de run en a besoin pour le bouton « J'aime » (toggleFav
      // cible l'id de la génération, pas son URL).
      item.id = genId;
    }
  }

  const allTerminal = nodes.every((n) => ["success", "fail", "skipped"].includes(row.nodeStates[n.id]?.status));
  row.status = allTerminal ? (nodes.some((n) => row.nodeStates[n.id]?.status === "fail") ? "failed" : "done") : "running";

  const runDone = rows.every((r) => r.status !== "running");
  const { error: updateError } = await sb.rpc("update_workflow_run", {
    p_id: runId,
    p_rows: rows,
    p_status: runDone ? "done" : "running",
  });
  if (updateError) console.error("workflow callback — update_workflow_run:", updateError.message);

  return NextResponse.json({ ok: true }, { status: 200 });
}
