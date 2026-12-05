// Second fournisseur d'images : Grsai (revendeur de modèles Google, bien moins
// cher que kie.ai sur la famille Nano Banana). Serveur uniquement.
//
// Contrat tel que documenté par les guides publics de Grsai — la doc officielle
// n'est lisible qu'une fois connecté au tableau de bord, donc les formes de
// réponse sont lues de façon tolérante (enveloppe `data` présente ou non, noms
// de champs voisins) plutôt que supposées exactes :
//   POST {host}/v1/draw/nano-banana   { model, prompt, aspectRatio, imageSize?, urls?, webHook: "-1" }
//        → avec webHook "-1", renvoie tout de suite un identifiant de tâche
//   POST {host}/v1/draw/result        { id } → { status, progress, results:[{url}], failure_reason }
export const GRSAI_PREFIX = "grsai/";
export const GRSAI_TASK_PREFIX = "grsai:";
export const GRSAI_MISSING_KEY_MSG =
  "Clé API Grsai manquante : clique sur l'avatar en haut à droite pour coller ta clé Grsai (nécessaire pour les modèles « via Grsai »).";

// Deux hôtes publics apparaissent selon les guides ; on essaie les deux, dans
// l'ordre, comme le fait déjà l'upload kie.ai avec ses deux adresses.
// GRSAI_API_HOST (facultatif) passe en premier si l'hôte change un jour.
const HOSTS = [process.env.GRSAI_API_HOST, "https://grsaiapi.com", "https://api.grsai.com"].filter(Boolean);

const headers = (key) => ({ Authorization: `Bearer ${key}`, "Content-Type": "application/json" });

// Certaines réponses enveloppent le contenu dans `data`, d'autres non.
const body = (json) => (json && typeof json.data === "object" && json.data ? json.data : json || {});

async function post(path, key, payload) {
  let last = { error: "Grsai injoignable." };
  for (const host of HOSTS) {
    try {
      const res = await fetch(`${host}${path}`, { method: "POST", headers: headers(key), body: JSON.stringify(payload) });
      const text = await res.text();
      let json;
      try {
        json = JSON.parse(text);
      } catch {
        // Une page HTML (mauvais hôte, WAF) n'est pas une réponse d'API : on passe à l'hôte suivant.
        last = { error: `Réponse inattendue de Grsai (HTTP ${res.status}).` };
        continue;
      }
      return { json, status: res.status };
    } catch (e) {
      last = { error: e.message || last.error };
    }
  }
  return last;
}

// `input` : { prompt, aspectRatio, imageSize?, urls? } (voir buildInput des
// modèles « grsai/… » dans lib/models.js). Renvoie { taskId } ou { error }.
export async function grsaiCreate(key, modelId, input) {
  const r = await post("/v1/draw/nano-banana", key, {
    model: modelId.slice(GRSAI_PREFIX.length),
    ...input,
    webHook: "-1",
  });
  if (r.error) return { error: r.error };
  const d = body(r.json);
  const id = d.id || d.task_id || d.taskId || r.json.id;
  if (id) return { taskId: `${GRSAI_TASK_PREFIX}${id}` };
  return { error: r.json.msg || r.json.message || d.error || d.failure_reason || `Erreur Grsai (HTTP ${r.status}).` };
}

// Même forme que les résultats de /api/task côté kie.ai.
export async function grsaiPoll(key, taskId) {
  const id = taskId.slice(GRSAI_TASK_PREFIX.length);
  const r = await post("/v1/draw/result", key, { id });
  if (r.error) return { taskId, state: "waiting", urls: [], failMsg: "", pollError: r.error };

  const d = body(r.json);
  const urls = (d.results || []).map((x) => x?.url).filter(Boolean);
  if (d.status === "succeeded" || (urls.length && (d.progress ?? 100) >= 100)) {
    return { taskId, state: "success", urls, failMsg: "", progress: 100, creditsConsumed: null };
  }
  if (d.status === "failed") {
    return { taskId, state: "fail", urls: [], failMsg: d.failure_reason || d.error || "Génération échouée chez Grsai.", progress: null, creditsConsumed: null };
  }
  // Tâche inconnue / clé refusée : erreur définitive, sinon la carte serait
  // resondée à vie (même garde que /api/task côté kie.ai).
  if (r.json.code && r.json.code !== 0 && !d.status) {
    return { taskId, state: "fail", urls: [], failMsg: r.json.msg || "Tâche introuvable chez Grsai.", progress: null, creditsConsumed: null };
  }
  return { taskId, state: "generating", urls: [], failMsg: "", progress: d.progress ?? null, creditsConsumed: null };
}

// Solde d'une clé : POST /client/openapi/getAPIKeyCredits { apiKey }. Hors de la
// doc publique — l'existence de l'endpoint est vérifiée (une fausse clé répond
// « apikey不存在 »), mais le nom du champ du solde l'est moins : on cherche
// donc un nombre de façon tolérante. Renvoie { credits } (credits peut être
// null si la clé est valide mais le solde illisible) ou { invalid: true } ou
// { error }.
export async function grsaiCredits(key) {
  const r = await post("/client/openapi/getAPIKeyCredits", key, { apiKey: key });
  if (r.error) return { error: r.error };
  const j = r.json;
  const d = j.data;
  if (j.code === 0) {
    let credits = null;
    if (typeof d === "number") credits = d;
    else if (d && typeof d === "object") {
      const direct = d.credits ?? d.credit ?? d.balance ?? d.remaining ?? d.remain ?? d.surplus;
      credits = Number.isFinite(Number(direct)) && direct !== null && direct !== "" ? Number(direct) : null;
      if (credits === null) {
        const first = Object.values(d).find((v) => typeof v === "number");
        credits = first ?? null;
      }
    }
    return { credits, raw: d ?? null };
  }
  // « apikey不存在 » (n'existe pas), « apikey error », ou session non authentifiée.
  if (j.code === -10000 || /apikey/i.test(String(j.msg || ""))) return { invalid: true };
  return { error: j.msg || `Erreur Grsai (HTTP ${r.status}).` };
}
