// Cœur partagé du MCP (app/api/mcp) et de l'API REST (app/api/v1) : même
// authentification par jeton, mêmes appels kie.ai, mêmes règles (modes les
// moins chers par défaut, relance du lip sync saturé…). Chaque opération
// renvoie des données structurées — le MCP les met en phrases pour l'agent,
// l'API REST les renvoie telles quelles en JSON. Serveur uniquement.
import crypto from "crypto";
import { GRSAI_TASK_PREFIX, grsaiCreate, grsaiPoll } from "./grsai";
import { z } from "zod";
import { createClient } from "@supabase/supabase-js";
import {
  IMAGE_MODELS,
  VIDEO_MODELS,
  SPEECH_MODELS,
  MUSIC_MODELS,
  buildRequest,
  findTransform,
} from "./models";

export const KIE_CREATE = "https://api.kie.ai/api/v1/jobs/createTask";
export const KIE_RECORD = "https://api.kie.ai/api/v1/jobs/recordInfo";
export const KIE_CREDITS = "https://api.kie.ai/api/v1/chat/credit";
// Mêmes hôtes que app/api/upload/route.js : un appelant MCP/API n'a pas
// forcément d'URL publique pour son fichier, seulement ses octets. On les
// héberge nous-mêmes chez kie.ai, comme le fait déjà l'app web.
const KIE_UPLOAD_URLS = [
  "https://api.kie.ai/api/file-stream-upload",
  "https://kieai.redpandaai.co/api/file-stream-upload",
];
export const MAX_UPLOAD_BYTES = 30 * 1024 * 1024;

// Lip sync vidéo → vidéo (Volcengine / ByteDance, docs.kie.ai/market/
// volcengine/video-to-video-lip-sync). Tarif kie.ai relevé le 25/09/2026 :
// 8 crédits/s ($0.04/s) quel que soit le mode, facturé sur la durée de
// SORTIE — qui suit l'audio, pas la vidéo (vidéo coupée si plus longue,
// bouclée si plus courte).
export const LIP_SYNC_MODEL = "volcengine/video-to-video-lip-sync";
export const LIP_SYNC_MODEL_NAME = "Lip Sync (Volcengine)";
export const LIP_SYNC_CREDITS_PER_SECOND = 8;
// kie.ai refuse un audio de plus de 10 Mo ; côté vidéo sa limite est 500 Mo,
// mais une vidéo passée en base64 n'a de toute façon aucune chance
// d'approcher ça — on garde le plafond d'upload habituel.
const MAX_LIP_SYNC_AUDIO_BYTES = 10 * 1024 * 1024;

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";

// Erreur « métier » : message déjà lisible par un humain/agent, plus de quoi
// choisir un code HTTP côté REST (`status`) et retrouver la tâche sur
// kie.ai/logs (`taskId`).
export class PlancheError extends Error {
  constructor(message, { status = 502, taskId, busy = false, attempts, raw } = {}) {
    super(message);
    this.status = status;
    this.taskId = taskId;
    this.busy = busy;
    this.attempts = attempts;
    this.raw = raw;
  }
}

// Ramène une valeur demandée vers une option réellement acceptée par le
// modèle : chaque modèle a ses propres listes (résolutions, ratios, durées).
export const pick = (wanted, allowed, fallback) =>
  allowed?.includes(wanted) ? wanted : allowed?.includes(fallback) ? fallback : allowed?.[0];

export function getSupabaseAdmin() {
  if (!SUPABASE_URL || !SUPABASE_KEY) return null;
  return createClient(SUPABASE_URL, SUPABASE_KEY);
}

// `get_mcp_user` renvoie la clé kie.ai ET l'id du compte : sans le second,
// impossible d'écrire la génération dans l'historique Planche de son
// propriétaire.
export async function authFromToken(token) {
  if (!token) return null;
  const sb = getSupabaseAdmin();
  if (!sb) return null;
  const { data, error } = await sb.rpc("get_mcp_user", { p_token: token });
  const row = data?.[0];
  if (error || !row?.kie_api_key) return null;
  // Clé Grsai du même compte (facultative) : une RPC distincte, à jeton, pour
  // ne pas changer le type de retour de get_mcp_user. Si la migration n'est
  // pas jouée, la fonction n'existe pas → pas de Grsai, rien d'autre ne casse.
  const { data: grsaiKey } = await sb.rpc("get_mcp_grsai_key", { p_token: token });
  return { apiKey: row.kie_api_key, grsaiKey: typeof grsaiKey === "string" ? grsaiKey : "", userId: row.user_id, token };
}

export const bearerToken = (req) =>
  (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();

// Enregistre une génération réussie dans l'historique Planche, pour qu'elle
// apparaisse dans la galerie au prochain chargement de l'app (qui l'archive
// alors elle-même en stockage permanent, comme toute autre génération).
// N'échoue jamais bruyamment : un raté ici ne doit pas priver l'appelant du
// résultat qu'il vient d'obtenir, seulement le laisser hors de la galerie.
//
// Avec un taskId, l'id est déterministe : la table ignore les doublons
// (`on conflict do nothing`), donc interroger dix fois la même tâche
// terminée ne l'ajoute qu'une fois à la galerie.
export async function saveGeneration(token, gen) {
  const sb = getSupabaseAdmin();
  if (!sb || !token) return;
  try {
    await sb.rpc("insert_mcp_generation", {
      p_token: token,
      p_id: gen.taskId ? `task-${gen.taskId}` : `mcp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      p_type: gen.type,
      p_prompt: gen.prompt || "",
      p_model_name: gen.modelName || "",
      p_model_id: gen.modelId || "",
      p_aspect_ratio: gen.aspectRatio || "",
      p_resolution: gen.resolution || "",
      p_duration: gen.duration || "",
      p_mode: gen.mode || "",
      p_urls: gen.urls || [],
    });
  } catch (e) {
    console.error("saveGeneration error:", e.message);
  }
}

// Le format de `resultJson` dépend du type de sortie (voir docs.kie.ai/
// market/common/get-task-detail) : `{resultUrls: [...]}` pour la plupart des
// modèles image/vidéo/audio, mais Suno (musique) renvoie plusieurs pistes
// avec leurs propres métadonnées — d'où plusieurs chemins essayés avant
// d'abandonner.
export function extractResultUrls(resultJson) {
  let parsed = {};
  try {
    parsed = JSON.parse(resultJson || "{}");
  } catch {
    return [];
  }
  // Suno (ai-music-api/generate) ne suit PAS le schéma générique
  // {resultUrls:[...]} des autres modèles : kie.ai repasse tel quel un
  // sous-objet de sa propre API Suno, {code, data:[{audio_url, duration,
  // title, ...}, ...], msg} — confirmé le 14/09/2026 sur une vraie réponse.
  const depuisSuno = Array.isArray(parsed.data)
    ? parsed.data.map((t) => t.audio_url || t.audioUrl || t.url).filter(Boolean)
    : null;
  const depuisPistes = Array.isArray(parsed.resultObject?.tracks)
    ? parsed.resultObject.tracks.map((t) => t.audio_url || t.audioUrl || t.url).filter(Boolean)
    : null;
  return (
    depuisSuno ||
    parsed.resultUrls ||
    parsed.result_urls ||
    parsed.resultObject?.resultUrls ||
    parsed.resultObject?.audioUrls ||
    depuisPistes ||
    []
  );
}

// Durée de chaque piste Suno — vide pour tout autre modèle.
function extractSunoDurations(resultJson) {
  try {
    const parsed = JSON.parse(resultJson || "{}");
    return Array.isArray(parsed.data) ? parsed.data.map((t) => t.duration) : [];
  } catch {
    return [];
  }
}

// Saturation passagère plutôt qu'erreur définitive : codes kie.ai 429/430
// (fréquence d'appel), 455/503 (service indisponible), 500, ou message du
// fournisseur amont (Volcengine renvoie « The server is busy »). Ça vaut le
// coup de relancer ; une URL invalide, non.
export function isBusyError(code, msg) {
  if ([429, 430, 455, 500, 502, 503, 504].includes(Number(code))) return true;
  return /concurren|rate limit|api limit|qps|busy|overload|satur|too many|frequen|try (again )?later|unavailable|queue full/i.test(
    String(msg || "")
  );
}

async function kieCreate(apiKey, body) {
  const res = await fetch(KIE_CREATE, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { json, httpStatus: res.status };
}

// createTask + contrôle de la réponse : renvoie le taskId ou lève une
// PlancheError au message identique à celui qu'affichait déjà le MCP.
async function createTaskOrThrow(apiKey, body) {
  const { json, httpStatus } = await kieCreate(apiKey, body);
  if (json.code !== 200 || !json.data?.taskId) {
    throw new PlancheError(`Erreur kie.ai (code ${json.code ?? httpStatus}) : ${json.msg || "Erreur inconnue"}`, {
      status: isBusyError(json.code, json.msg) ? 503 : 502,
      busy: isBusyError(json.code, json.msg),
    });
  }
  return json.data.taskId;
}

export async function pollUntilDone(apiKey, taskId, maxWait = 120000) {
  const start = Date.now();
  while (Date.now() - start < maxWait) {
    const res = await fetch(`${KIE_RECORD}?taskId=${encodeURIComponent(taskId)}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      cache: "no-store",
    });
    const json = await res.json();
    const d = json.data || {};
    if (d.state === "success") {
      const urls = extractResultUrls(d.resultJson);
      return { state: "success", urls, credits: d.creditsConsumed, raw: d.resultJson };
    }
    if (d.state === "fail") {
      return { state: "fail", error: d.failMsg || "Génération échouée", failCode: d.failCode, taskId };
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
  return { state: "timeout", error: "Timeout — la génération prend trop de temps", taskId };
}

// Même contrat que pollUntilDone, pour une tâche Grsai (identifiant « grsai:… »).
async function pollGrsaiUntilDone(key, taskId, maxWait = 120000) {
  const start = Date.now();
  while (Date.now() - start < maxWait) {
    const r = await grsaiPoll(key, taskId);
    if (r.state === "success") return { state: "success", urls: r.urls, credits: null, raw: "" };
    if (r.state === "fail") return { state: "fail", error: r.failMsg, taskId };
    await new Promise((res) => setTimeout(res, 3000));
  }
  return { state: "timeout", error: "Timeout — la génération prend trop de temps", taskId };
}

// Accepte soit une data URI (« data:image/png;base64,... »), soit du base64
// brut (l'appelant n'ayant alors aucun moyen de préciser le type — on
// retombe sur `defaultMime`).
function decodeBase64(input, defaultMime) {
  const s = String(input || "").trim();
  const m = /^data:([^;,]+);base64,(.+)$/s.exec(s);
  const mime = m ? m[1] : defaultMime;
  const b64 = m ? m[2] : s;
  return { buffer: Buffer.from(b64, "base64"), mime };
}

// Héberge des octets chez kie.ai et renvoie l'URL, prête à servir de référence.
export async function uploadBuffer(apiKey, buffer, mime, filename) {
  let lastError = "Upload impossible vers kie.ai.";
  for (const url of KIE_UPLOAD_URLS) {
    try {
      const form = new FormData();
      form.append("file", new Blob([buffer], { type: mime }), filename);
      form.append("uploadPath", "planche-mcp");
      const res = await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
      });
      const json = await res.json();
      const downloadUrl = json?.data?.downloadUrl || json?.data?.fileUrl;
      if ((json.code === 200 || json.success) && downloadUrl) return downloadUrl;
      lastError = json.msg || `Erreur upload (code ${json.code})`;
    } catch (e) {
      lastError = e.message || lastError;
    }
  }
  throw new PlancheError(lastError, { status: 502 });
}

export async function uploadBase64(apiKey, input, { defaultMime = "image/png", label = "Image", maxBytes = MAX_UPLOAD_BYTES } = {}) {
  const { buffer, mime } = decodeBase64(input, defaultMime);
  if (!buffer.length) throw new PlancheError(`${label} vide ou illisible.`, { status: 400 });
  if (buffer.length > maxBytes) {
    throw new PlancheError(`${label} : fichier trop lourd (${Math.round(maxBytes / 1024 / 1024)} Mo maximum).`, { status: 413 });
  }
  const ext = mime.split("/")[1] || "bin";
  const base = label.toLowerCase().normalize("NFD").replace(/[^a-z]/g, "") || "file";
  return uploadBuffer(apiKey, buffer, mime, `${base}.${ext}`);
}

/* ==========================================================================
   Liens d'envoi temporaires (outil MCP create_upload_url)

   Le fichier voyage par un simple `curl -T` depuis le terminal de l'agent, au
   lieu d'être recopié en base64 dans sa requête. L'URL est signée avec la clé
   kie.ai du compte (HMAC) : aucun secret supplémentaire à configurer, rien du
   jeton MCP n'y apparaît, et elle expire vite. Vercel plafonne le corps d'une
   requête de fonction à 4,5 Mo — d'où la limite ci-dessous.
   ========================================================================== */

export const UPLOAD_LINK_TTL_MS = 10 * 60 * 1000;
export const UPLOAD_LINK_MAX_BYTES = 4 * 1024 * 1024;
export const UPLOAD_MIME_BY_EXT = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  mp4: "video/mp4",
};

export function safeUploadName(name) {
  const clean = String(name || "image.png")
    .split(/[\\/]/)
    .pop()
    .replace(/[^\w.-]+/g, "_")
    .slice(-60);
  return clean || "image.png";
}

const uploadSig = (apiKey, userId, exp, filename) =>
  crypto.createHmac("sha256", apiKey).update(`upload|${userId}|${exp}|${filename}`).digest("hex");

export function signUploadPath(apiKey, userId, filename, ttlMs = UPLOAD_LINK_TTL_MS) {
  const exp = Date.now() + ttlMs;
  const name = safeUploadName(filename);
  return `${userId}/${exp}/${uploadSig(apiKey, userId, exp, name)}/${name}`;
}

export function verifyUploadSig(apiKey, userId, exp, sig, filename) {
  if (!apiKey || Number(exp) < Date.now()) return false;
  const expected = Buffer.from(uploadSig(apiKey, userId, exp, filename));
  const given = Buffer.from(String(sig || ""));
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

/* ==========================================================================
   Schémas d'entrée — partagés : le MCP les donne à server.tool (l'agent voit
   les descriptions), l'API REST les valide avec z.object(...).
   ========================================================================== */

export const IMAGE_IDS = IMAGE_MODELS.map((m) => m.id);
export const VIDEO_IDS = VIDEO_MODELS.map((m) => m.id);
export const SPEECH_IDS = SPEECH_MODELS.map((m) => m.id);
export const MUSIC_IDS = MUSIC_MODELS.map((m) => m.id);

export const imageShape = {
  prompt: z.string().describe("Description détaillée de l'image à générer, ou des modifications à apporter à l'image fournie"),
  model: z.enum(IMAGE_IDS).default("gpt-image-2-text-to-image").describe("Identifiant du modèle (voir list_models)"),
  aspect_ratio: z.string().default("auto").describe("Format, ex. 1:1, 16:9, 9:16, auto"),
  resolution: z.string().default("1K").describe("Qualité, ex. 1K, 2K, 4K"),
  reference_urls: z
    .array(z.string())
    .optional()
    .describe("URLs d'images de référence — bascule le modèle en image-to-image"),
  image_base64: z
    .string()
    .optional()
    .describe(
      "Image à modifier (image-to-image), en base64 ou en data URI (« data:image/png;base64,... »). Combinable avec reference_urls ; passée en premier."
    ),
};

export const videoShape = {
  prompt: z.string().describe("Description détaillée de la vidéo à générer"),
  model: z.enum(VIDEO_IDS).default("kling-3.0/video").describe("Identifiant du modèle (voir list_models)"),
  aspect_ratio: z.string().default("16:9").describe("Format, ex. 16:9, 9:16, 1:1"),
  duration: z.string().default("5").describe("Durée en secondes"),
  resolution: z.string().optional().describe("Résolution si le modèle en propose, ex. 720p, 1080p"),
  audio: z.boolean().default(false).describe("Générer le son (si le modèle le supporte)"),
  mode: z
    .string()
    .optional()
    .describe("Mode de rendu si le modèle en propose (ex. std, pro, 4K). Par défaut le moins cher."),
  first_frame_url: z.string().optional().describe("Image de départ — bascule en image-to-video"),
  reference_image_urls: z.array(z.string()).max(9).optional()
    .describe("Seedance 2.0 : images de référence (personnage, produit…), citées [Image1], [Image2]… dans le prompt. Incompatible avec first_frame_url."),
  reference_video_urls: z.array(z.string()).max(3).optional()
    .describe("Seedance 2.0 : vidéos de référence (2-15 s, 480p-720p), citées [Video1]…"),
  reference_audio_urls: z.array(z.string()).max(3).optional()
    .describe("Seedance 2.0 : voix / sons de référence (wav ou mp3, 2-15 s, 15 s au total), cités [Audio1]… — ex. la voix off à faire dire mot pour mot."),
  reference_audio_base64: z.array(z.string()).max(3).optional()
    .describe("Comme reference_audio_urls, mais fichiers en base64 ou data URI (« data:audio/mpeg;base64,... »), 15 Mo max chacun."),
};

export const speechShape = {
  text: z.string().describe("Le texte à lire à voix haute. Certains modèles supportent des tags comme [rires] ou [chuchote] directement dans le texte."),
  model: z.enum(SPEECH_IDS).default(SPEECH_MODELS[0].id).describe("Identifiant du modèle (voir list_models)"),
  voice: z
    .string()
    .optional()
    .describe("Identifiant de la voix (voir list_models pour la liste par modèle) — sinon la première voix du modèle."),
  stability: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe("ElevenLabs uniquement. Multilingue/Turbo : 0-1 libre (défaut 0.5). V3 : seulement 0 (variable), 0.5 (naturel) ou 1 (robuste) — toute autre valeur retombe sur 0.5."),
  similarity_boost: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe("ElevenLabs Multilingue/Turbo uniquement, 0-1 (défaut 0.75). Absent du schéma V3."),
  style: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe("ElevenLabs Multilingue/Turbo uniquement, exagération du style, 0-1 (défaut 0). Absent du schéma V3."),
  speed: z
    .number()
    .min(0.7)
    .max(1.2)
    .optional()
    .describe("ElevenLabs Multilingue/Turbo uniquement, vitesse de parole 0.7-1.2 (défaut 1). Absent du schéma V3."),
  language_code: z
    .string()
    .optional()
    .describe("Code langue ISO 639-1 (ex. fr, en). Turbo et V3 uniquement — multilingual-v2 refuse ce champ en erreur."),
};

export const musicShape = {
  prompt: z
    .string()
    .optional()
    .describe("Les paroles à chanter (obligatoire si instrumental=false — chantées telles quelles). Facultatif si instrumental=true : sert alors seulement de thème/ambiance."),
  model: z.enum(MUSIC_IDS).default(MUSIC_MODELS[0].id).describe("Identifiant du modèle (voir list_models)"),
  style: z.string().optional().describe("Style musical, ex. Pop, Lo-fi, Cinématique (voir list_models)"),
  instrumental: z.boolean().default(false).describe("true = sans paroles, uniquement la musique"),
  language: z
    .string()
    .optional()
    .describe("Code langue optionnel (fr, en, es, de, it, pt, ja, ko, ar, hi — voir list_models) : ajouté au style envoyé à Suno, qui n'a pas de champ langue dédié. Une orientation, pas une garantie stricte."),
};

export const lipSyncShape = {
  video_url: z
    .string()
    .optional()
    .describe("URL publique de la vidéo source (MP4/MOV, H.264 conseillé, 360p–1080p, 24–60 fps, une seule personne visible)"),
  video_base64: z
    .string()
    .optional()
    .describe("Vidéo source en base64 ou data URI (« data:video/mp4;base64,... ») si tu n'as pas d'URL — 30 Mo maximum."),
  audio_url: z
    .string()
    .optional()
    .describe("URL publique de la voix à faire prononcer (mp3, wav, aac, m4a, ogg — 10 Mo max). Idéalement une voix seule, sans musique."),
  audio_base64: z
    .string()
    .optional()
    .describe("Voix en base64 ou data URI (« data:audio/mpeg;base64,... ») si tu n'as pas d'URL — 10 Mo maximum."),
  mode: z
    .enum(["lite", "basic"])
    .default("lite")
    .describe("lite = personne de face, plan simple, plus rapide. basic = scènes plus complexes (plusieurs plans, visage moins frontal). Même prix."),
  separate_vocal: z
    .boolean()
    .default(false)
    .describe("Isoler la voix de l'audio (retire musique/bruit de fond) avant de synchroniser."),
  prompt: z
    .string()
    .optional()
    .describe("Courte description libre (ex. le texte prononcé), utilisée seulement comme légende dans la galerie Planche."),
};

export const editImageShape = {
  image_url: z.string().describe("URL de l'image à retoucher"),
  action: z.enum(["upscale", "removebg"]).describe("upscale = agrandir, removebg = détourer le fond"),
  factor: z.enum(["2", "4"]).default("2").describe("Facteur d'agrandissement (upscale uniquement)"),
};

/* ==========================================================================
   Opérations. `ctx` = { apiKey, token } (token = jeton Planche, pour la
   galerie). Les paramètres sont ceux des schémas ci-dessus, déjà validés.
   ========================================================================== */

// Attend l'image (quelques secondes à ~2 min). Avec `waitMs`, l'attente est
// plafonnée : si l'image n'est pas prête à temps, renvoie `{ pending: true,
// taskId }` au lieu d'échouer, pour que l'appelant suive la tâche avec getTask
// (les modèles lents dépassent le délai d'un appel d'outil côté client).
export async function generateImage(
  ctx,
  { prompt, model, aspect_ratio, resolution, reference_urls, image_base64 },
  { waitMs = 120000 } = {}
) {
  const m = IMAGE_MODELS.find((x) => x.id === model) || IMAGE_MODELS[0];

  // L'image envoyée en octets passe en premier : c'est elle que le prompt
  // « modifie », les reference_urls éventuelles ne font qu'ajouter du
  // contexte visuel supplémentaire.
  const demandees = [];
  if (image_base64) {
    try {
      demandees.push(await uploadBase64(ctx.apiKey, image_base64));
    } catch (e) {
      throw new PlancheError(`Impossible d'utiliser l'image fournie : ${e.message}`, { status: e.status || 400 });
    }
  }
  demandees.push(...(reference_urls || []));

  const refs = demandees.slice(0, m.maxRefs ?? 0);
  const referenceIgnored = demandees.length > 0 && (m.maxRefs ?? 0) === 0;

  const aspectRatio = pick(aspect_ratio, m.aspectRatios, "auto");
  const res = pick(resolution, m.resolutions, "1K");
  const built = buildRequest(m, { prompt, ratio: aspectRatio, resolution: res, refs });
  let taskId;
  let result;
  if (m.provider === "grsai") {
    // Modèles « · Grsai » : autre fournisseur, autre clé (celle du compte).
    if (!ctx.grsaiKey) {
      throw new PlancheError(
        "Ce modèle passe par Grsai : colle ta clé Grsai dans l'app Planche (avatar → Clé API Grsai), elle sera alors lue ici.",
        { status: 400 }
      );
    }
    const created = await grsaiCreate(ctx.grsaiKey, built.model, built.input);
    if (created.error) throw new PlancheError(created.error, { status: 502 });
    taskId = created.taskId;
    result = await pollGrsaiUntilDone(ctx.grsaiKey, taskId, waitMs);
  } else {
    taskId = await createTaskOrThrow(ctx.apiKey, built);
    result = await pollUntilDone(ctx.apiKey, taskId, waitMs);
  }
  if (result.state === "timeout" && waitMs < 120000) {
    return { pending: true, taskId, model: { id: m.id, name: m.name } };
  }
  if (result.state !== "success" || !result.urls.length) {
    throw new PlancheError(result.error || "Échec de la génération", { taskId, busy: isBusyError(result.failCode, result.error) });
  }
  await saveGeneration(ctx.token, {
    taskId,
    type: "image",
    prompt,
    modelName: m.name,
    modelId: m.id,
    aspectRatio,
    resolution: res,
    urls: result.urls,
  });
  return { taskId, model: { id: m.id, name: m.name }, urls: result.urls, credits: result.credits, aspectRatio, resolution: res, referenceIgnored };
}

// Asynchrone : renvoie le taskId tout de suite (voir getTask).
export async function startVideo(ctx, { prompt, model, aspect_ratio, duration, resolution, audio, mode, first_frame_url,
  reference_image_urls, reference_video_urls, reference_audio_urls, reference_audio_base64 }) {
  const m = VIDEO_MODELS.find((x) => x.id === model) || VIDEO_MODELS[0];
  let multi = null;
  if (reference_image_urls?.length || reference_video_urls?.length || reference_audio_urls?.length || reference_audio_base64?.length) {
    if (!m.multimodalRefs) {
      throw new PlancheError(`${m.name} n'accepte pas de références image/vidéo/voix (seulement Seedance 2.0 / 2.5 et Wan 3.0).`, { status: 400 });
    }
    if (first_frame_url) {
      throw new PlancheError("first_frame_url et les références (reference_*) ne peuvent pas être utilisés ensemble (limite kie.ai).", { status: 400 });
    }
    const audios = [...(reference_audio_urls || [])];
    try {
      for (const a of reference_audio_base64 || []) {
        audios.push(await uploadBase64(ctx.apiKey, a, { defaultMime: "audio/mpeg", label: "Audio", maxBytes: 15 * 1024 * 1024 }));
      }
    } catch (e) {
      throw new PlancheError(`Impossible d'utiliser l'audio fourni : ${e.message}`, { status: e.status || 400 });
    }
    if (audios.length > 3) throw new PlancheError("3 voix de référence maximum.", { status: 400 });
    multi = { images: reference_image_urls || [], videos: reference_video_urls || [], audios };
  }
  const taskId = await createTaskOrThrow(
    ctx.apiKey,
    buildRequest(m, {
      prompt,
      ratio: pick(aspect_ratio, m.aspectRatios, "16:9"),
      resolution: pick(resolution, m.resolutions, "720p"),
      duration: pick(String(duration), m.durations, "5"),
      // Le mode le MOINS cher par défaut, pas le plus cher : un « pro »
      // systématique coûtait ~30 % de plus que « std » sur Kling 3.0.
      mode: mode && m.modes?.includes(mode) ? mode : m.modes?.[0],
      audio: m.audio ? audio : false,
      refs: first_frame_url ? [first_frame_url] : [],
      multi,
    })
  );
  return { taskId, model: { id: m.id, name: m.name } };
}

// Synchrone : un TTS prend quelques secondes.
export async function generateSpeech(ctx, { text, model, voice, stability, similarity_boost, style, speed, language_code }) {
  const m = SPEECH_MODELS.find((x) => x.id === model) || SPEECH_MODELS[0];
  const v = m.voices.find((x) => x.id === voice) || m.voices[0];
  const taskId = await createTaskOrThrow(
    ctx.apiKey,
    buildRequest(m, {
      prompt: text,
      voice: v.id,
      stability,
      similarityBoost: similarity_boost,
      style,
      speed,
      // multilingual-v2 n'accepte pas `language_code` : son buildInput ne le
      // lit tout simplement jamais (voir lib/models.js).
      languageCode: language_code,
      refs: [],
    })
  );

  const result = await pollUntilDone(ctx.apiKey, taskId, 120000);
  if (result.state === "success" && result.urls.length) {
    await saveGeneration(ctx.token, { taskId, type: "speech", prompt: text, modelName: m.name, modelId: m.id, urls: result.urls });
    return { taskId, model: { id: m.id, name: m.name }, voice: { id: v.id, name: v.name }, urls: result.urls, credits: result.credits };
  }
  if (result.state === "success") {
    // `state: success` mais aucune URL reconnue : on donne la réponse brute
    // pour diagnostiquer le bon chemin au lieu de deviner à l'aveugle.
    throw new PlancheError(
      `Tâche terminée (crédits débités), mais aucune URL reconnue dans la réponse kie.ai.\nRéponse brute : ${result.raw || "(vide)"}`,
      { taskId, raw: result.raw }
    );
  }
  throw new PlancheError(result.error || "Échec de la génération vocale", { taskId, busy: isBusyError(result.failCode, result.error) });
}

// Asynchrone : Suno peut prendre plusieurs minutes pour plusieurs pistes.
export async function startMusic(ctx, { prompt, model, style, instrumental, language }) {
  if (!instrumental && !prompt?.trim()) {
    throw new PlancheError("`prompt` (les paroles) est requis quand instrumental est false.", { status: 400 });
  }
  const m = MUSIC_MODELS.find((x) => x.id === model) || MUSIC_MODELS[0];
  const styleUsed = style && m.styles.includes(style) ? style : m.styles[0];
  const taskId = await createTaskOrThrow(
    ctx.apiKey,
    buildRequest(m, { prompt: prompt || "", style: styleUsed, instrumental, languageCode: language || "", refs: [] })
  );
  return { taskId, model: { id: m.id, name: m.name }, style: styleUsed, instrumental };
}

// Lance le lip sync en relançant tant que Volcengine est saturé (~1 min
// max). Renvoie { status: "done", urls } si la vidéo est déjà prête, sinon
// { status: "running", taskId } à suivre avec getTask.
export async function lipSync(ctx, { video_url, video_base64, audio_url, audio_base64, mode = "lite", separate_vocal = false, prompt }) {
  if (!video_url && !video_base64) {
    throw new PlancheError("Il faut une vidéo : video_url ou video_base64.", { status: 400 });
  }
  if (!audio_url && !audio_base64) {
    throw new PlancheError("Il faut un audio : audio_url ou audio_base64 (par ex. l'URL renvoyée par generate_speech).", { status: 400 });
  }

  let videoUrl = video_url;
  let audioUrl = audio_url;
  try {
    if (!videoUrl) {
      videoUrl = await uploadBase64(ctx.apiKey, video_base64, { defaultMime: "video/mp4", label: "Vidéo" });
    }
    if (!audioUrl) {
      audioUrl = await uploadBase64(ctx.apiKey, audio_base64, {
        defaultMime: "audio/mpeg",
        label: "Audio",
        maxBytes: MAX_LIP_SYNC_AUDIO_BYTES,
      });
    }
  } catch (e) {
    throw new PlancheError(`Impossible d'utiliser le fichier fourni : ${e.message}`, { status: e.status || 400 });
  }

  const body = JSON.stringify({
    model: LIP_SYNC_MODEL,
    input: {
      mode,
      video_url: videoUrl,
      audio_url: audioUrl,
      separate_vocal,
      // Scène/locuteur : seulement accepté en basic, et c'est précisément ce
      // qui justifie de choisir basic.
      open_scenedet: mode === "basic",
      // Lite : boucle la vidéo si l'audio est plus long (défaut kie.ai aussi,
      // explicité pour ne pas dépendre d'un défaut distant).
      ...(mode === "lite" ? { align_audio: true } : {}),
    },
  });
  const caption = prompt?.trim() || "Lip sync";

  // Volcengine plafonne le nombre de lip sync simultanés côté ByteDance :
  // quand c'est plein, la tâche est acceptée par kie.ai puis échoue en
  // quelques secondes (« The server is busy »). On relance nous-mêmes, avec
  // un délai croissant, tant qu'on reste sous le budget de temps qu'un
  // client MCP tolère (~60-100 s avant d'abandonner un appel d'outil).
  const BUDGET_MS = 55000;
  const start = Date.now();
  let lastError = "";
  const attempts = [];
  for (let attempt = 1; Date.now() - start < BUDGET_MS; attempt++) {
    const { json, httpStatus } = await kieCreate(ctx.apiKey, body);
    if (json.code !== 200 || !json.data?.taskId) {
      lastError = `Erreur kie.ai (code ${json.code ?? httpStatus}) : ${json.msg || "Erreur inconnue"}`;
      console.error("lip_sync createTask:", lastError);
      if (!isBusyError(json.code, json.msg)) throw new PlancheError(lastError);
    } else {
      const taskId = json.data.taskId;
      attempts.push(taskId);
      // Un refus pour saturation tombe vite ; au-delà de ~20 s la tâche est
      // réellement en cours et getTask prend le relais.
      const early = await pollUntilDone(ctx.apiKey, taskId, 20000);
      if (early.state === "success" && early.urls.length) {
        await saveGeneration(ctx.token, {
          taskId,
          type: "video",
          prompt: caption,
          modelName: LIP_SYNC_MODEL_NAME,
          modelId: LIP_SYNC_MODEL,
          urls: early.urls,
        });
        return { status: "done", taskId, urls: early.urls, credits: early.credits, mode, caption };
      }
      if (early.state !== "fail") return { status: "running", taskId, mode, caption };
      lastError = `Échec kie.ai : ${early.error}`;
      console.error(`lip_sync task ${taskId} failed:`, early.error);
      if (!isBusyError(null, early.error)) throw new PlancheError(lastError, { taskId });
    }
    await new Promise((r) => setTimeout(r, Math.min(3000 * attempt, 10000)));
  }

  throw new PlancheError(
    `Le service de lip sync (Volcengine) est saturé en ce moment — plusieurs relances automatiques ont échoué pendant ~1 min.\n` +
      `Dernière erreur : ${lastError}` +
      (attempts.length ? `\nTâches tentées (aucune facturée) : ${attempts.join(", ")}` : ""),
    { status: 503, busy: true, attempts }
  );
}

// Retrouve dans le catalogue le modèle derrière un id kie.ai (y compris les
// variantes image-to-image / image-to-video), pour savoir quel type de
// génération ranger dans la galerie sans que l'appelant ait à le repréciser.
const CATALOG = [
  ["image", IMAGE_MODELS],
  ["video", VIDEO_MODELS],
  ["speech", SPEECH_MODELS],
  ["music", MUSIC_MODELS],
];
function describeKieModel(kieModelId) {
  if (kieModelId === LIP_SYNC_MODEL) return { type: "video", id: LIP_SYNC_MODEL, name: LIP_SYNC_MODEL_NAME };
  for (const [type, models] of CATALOG) {
    const m = models.find((x) => [x.id, x.i2iId, x.i2vId].includes(kieModelId));
    if (m) return { type, id: m.id, name: m.name };
  }
  return null;
}

// kie.ai renvoie la requête d'origine dans `param` (chaîne JSON) : on y
// retrouve le prompt sans que l'appelant ait à le repasser.
function promptFromParam(param) {
  try {
    const p = JSON.parse(param || "{}");
    const i = p.input || {};
    return i.prompt || i.text || i.dialogue?.[0]?.text || i.dialogue_turns?.[0]?.text || p.prompt || "";
  } catch {
    return "";
  }
}

// Un seul relevé instantané. `meta` (type/prompt/modelName/modelId) est
// facultatif : à défaut, déduit de la tâche elle-même. Une tâche réussie est
// ajoutée à la galerie Planche (une seule fois, voir saveGeneration).
export async function getTask(ctx, taskId, meta = {}) {
  if (taskId.startsWith(GRSAI_TASK_PREFIX)) {
    if (!ctx.grsaiKey) {
      throw new PlancheError("Tâche Grsai : colle ta clé Grsai dans l'app Planche pour pouvoir la suivre ici.", { status: 400, taskId });
    }
    const g = await grsaiPoll(ctx.grsaiKey, taskId);
    const base = { taskId, model: { id: "grsai/image", name: "Grsai" } };
    if (g.state === "success") {
      await saveGeneration(ctx.token, {
        taskId,
        type: "image",
        prompt: meta.prompt || "",
        modelName: meta.modelName || "Grsai",
        modelId: meta.modelId || "grsai",
        urls: g.urls,
      });
      return { ...base, state: "success", urls: g.urls, credits: null };
    }
    if (g.state === "fail") return { ...base, state: "fail", error: g.failMsg, failCode: null, busy: false };
    return { ...base, state: "running", kieState: g.state, progress: g.progress ?? null };
  }
  const res = await fetch(`${KIE_RECORD}?taskId=${encodeURIComponent(taskId)}`, {
    headers: { Authorization: `Bearer ${ctx.apiKey}` },
    cache: "no-store",
  });
  const json = await res.json().catch(() => ({}));
  const d = json.data;
  if (!d) {
    throw new PlancheError(`Tâche introuvable : ${json.msg || "réponse vide de kie.ai"}`, { status: 404, taskId });
  }

  const known = describeKieModel(d.model);
  const base = { taskId, model: known ? { id: known.id, name: known.name } : { id: d.model || "", name: "" } };

  if (d.state === "success") {
    const urls = extractResultUrls(d.resultJson);
    if (!urls.length) {
      return { ...base, state: "success", urls: [], credits: d.creditsConsumed, raw: d.resultJson };
    }
    const type = meta.type || known?.type;
    if (type) {
      await saveGeneration(ctx.token, {
        taskId,
        type,
        prompt: meta.prompt || promptFromParam(d.param) || known?.name || "",
        modelName: meta.modelName || known?.name || "",
        modelId: meta.modelId || known?.id || d.model || "",
        urls,
      });
    }
    return { ...base, state: "success", urls, durations: extractSunoDurations(d.resultJson), credits: d.creditsConsumed };
  }
  if (d.state === "fail") {
    console.error(`getTask ${taskId} failed:`, d.failCode, d.failMsg);
    return {
      ...base,
      state: "fail",
      error: d.failMsg || "Erreur de génération",
      failCode: d.failCode || null,
      busy: isBusyError(d.failCode, d.failMsg),
    };
  }
  return { ...base, state: "running", kieState: d.state || "waiting", progress: d.progress ?? null };
}

export async function editImage(ctx, { image_url, action, factor = "2" }) {
  const t = findTransform(action);
  if (!t) throw new PlancheError("Action inconnue.", { status: 400 });
  const taskId = await createTaskOrThrow(ctx.apiKey, {
    model: t.id,
    input: t.buildInput({ imageUrl: image_url, option: factor }),
  });
  const result = await pollUntilDone(ctx.apiKey, taskId, 180000);
  if (result.state !== "success" || !result.urls.length) {
    throw new PlancheError(result.error || "Échec de la retouche", { taskId });
  }
  await saveGeneration(ctx.token, {
    taskId,
    type: "image",
    prompt: `${t.name} (${action}${action === "upscale" ? ` ${factor}x` : ""})`,
    modelName: t.name,
    modelId: t.id,
    urls: result.urls,
  });
  return { taskId, transform: { id: t.id, key: t.key, name: t.name }, urls: result.urls, credits: result.credits };
}

export async function getCredits(ctx) {
  const res = await fetch(KIE_CREDITS, {
    headers: { Authorization: `Bearer ${ctx.apiKey}` },
    cache: "no-store",
  });
  const json = await res.json().catch(() => ({}));
  if (json.code !== 200) {
    throw new PlancheError(`Impossible de vérifier les crédits : ${json.msg || "Erreur"}`);
  }
  return Number(json.data) || 0;
}
