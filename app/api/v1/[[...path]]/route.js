import { z } from "zod";
import {
  IMAGE_MODELS,
  VIDEO_MODELS,
  SPEECH_MODELS,
  MUSIC_MODELS,
  TRANSFORMS,
} from "../../../../lib/models";
// Même cœur que le MCP (app/api/mcp) : même jeton, mêmes appels kie.ai,
// mêmes règles. Ici les résultats sont renvoyés tels quels en JSON, pour
// n8n, Make, Zapier ou n'importe quel script.
import {
  PlancheError,
  authFromToken,
  bearerToken,
  imageShape,
  videoShape,
  speechShape,
  musicShape,
  lipSyncShape,
  editImageShape,
  generateImage,
  startVideo,
  generateSpeech,
  startMusic,
  lipSync,
  getTask,
  editImage,
  getCredits,
  LIP_SYNC_MODEL,
  LIP_SYNC_MODEL_NAME,
  LIP_SYNC_CREDITS_PER_SECOND,
} from "../../../../lib/planche";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

const json = (body, status = 200) =>
  new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...CORS_HEADERS },
  });

const erreur = (status, message, extra = {}) => json({ ok: false, error: { message, ...extra } }, status);

const succes = (r) => ({ ok: true, ...r });

// Le catalogue en JSON : ce qu'un appelant doit savoir pour choisir un modèle
// et des options valides (le serveur ramène de toute façon une option
// invalide vers la plus proche acceptée, comme le MCP).
function catalogue() {
  const base = (m) => ({ id: m.id, name: m.name, description: m.desc || "" });
  return {
    images: IMAGE_MODELS.map((m) => ({
      ...base(m),
      aspect_ratios: m.aspectRatios || [],
      resolutions: m.resolutions || [],
      max_reference_images: m.maxRefs ?? 0,
    })),
    videos: VIDEO_MODELS.map((m) => ({
      ...base(m),
      aspect_ratios: m.aspectRatios || [],
      resolutions: m.resolutions || [],
      durations: m.durations || [],
      modes: m.modes || [],
      audio: !!m.audio,
      image_to_video: !!m.i2vId,
      reference_inputs: !!m.multimodalRefs,
    })),
    speech: SPEECH_MODELS.map((m) => ({
      ...base(m),
      supports_language: !!m.supportsLanguage,
      voices: m.voices.map((v) => ({ id: v.id, name: v.name })),
    })),
    music: MUSIC_MODELS.map((m) => ({ ...base(m), styles: m.styles })),
    lip_sync: [
      {
        id: LIP_SYNC_MODEL,
        name: LIP_SYNC_MODEL_NAME,
        description: "Vidéo + audio → vidéo synchronisée",
        modes: ["lite", "basic"],
        credits_per_second: LIP_SYNC_CREDITS_PER_SECOND,
      },
    ],
    edits: TRANSFORMS.filter((t) => ["upscale", "removebg"].includes(t.key)).map((t) => ({ action: t.key, name: t.name })),
  };
}

// Documentation minimale servie par GET /api/v1 — de quoi démarrer sans
// ouvrir le code.
function index(origin) {
  const b = `${origin}/api/v1`;
  return {
    name: "Planche API",
    version: "1",
    auth: "En-tête `Authorization: Bearer <jeton>` — le même jeton que le connecteur MCP (menu compte de Planche → Connecteurs MCP).",
    endpoints: {
      "GET /models": `${b}/models — catalogue des modèles, voix, styles et options`,
      "GET /credits": `${b}/credits — solde kie.ai`,
      "POST /images": "Synchrone. { prompt, model?, aspect_ratio?, resolution?, reference_urls?, image_base64? } → { urls }",
      "POST /videos": "Asynchrone. { prompt, model?, aspect_ratio?, duration?, resolution?, audio?, mode?, first_frame_url? | reference_image_urls?, reference_video_urls?, reference_audio_urls?, reference_audio_base64? (Seedance 2.0) } → { task_id }",
      "POST /speech": "Synchrone. { text, model?, voice?, stability?, similarity_boost?, style?, speed?, language_code? } → { urls }",
      "POST /music": "Asynchrone. { prompt?, model?, style?, instrumental?, language? } → { task_id }",
      "POST /lip-sync": "{ video_url | video_base64, audio_url | audio_base64, mode?, separate_vocal?, prompt? } → { status: done, urls } ou { status: running, task_id }",
      "POST /edit-image": "Synchrone. { image_url, action: upscale|removebg, factor? } → { urls }",
      "GET /tasks/{task_id}": "État d'une tâche asynchrone → { state: running|success|fail, urls? }",
    },
    notes: [
      "Les URLs de résultat expirent après 14 jours ; chaque résultat rejoint aussi la galerie Planche, qui l'archive.",
      "Les appels synchrones peuvent durer jusqu'à ~2 min (images) ; prévois un timeout client en conséquence.",
      "Erreurs : { ok: false, error: { message, task_id? } } avec 400 (paramètres), 401 (jeton), 404, 502 (kie.ai), 503 (fournisseur saturé, réessaie plus tard).",
    ],
  };
}

const ROUTES_POST = {
  images: { shape: imageShape, run: generateImage },
  videos: { shape: videoShape, run: startVideo },
  speech: { shape: speechShape, run: generateSpeech },
  music: { shape: musicShape, run: startMusic },
  "lip-sync": { shape: lipSyncShape, run: lipSync },
  "edit-image": { shape: editImageShape, run: editImage },
};

// Renomme taskId → task_id pour rester cohérent avec le reste de l'API
// (snake_case côté JSON, comme les paramètres d'entrée).
function versJson(r) {
  const { taskId, ...rest } = r;
  return taskId ? { task_id: taskId, ...rest } : rest;
}

function versErreur(e) {
  if (e instanceof PlancheError) {
    return erreur(e.status || 502, e.message, {
      ...(e.taskId ? { task_id: e.taskId } : {}),
      ...(e.attempts?.length ? { attempted_task_ids: e.attempts } : {}),
      ...(e.busy ? { retryable: true } : {}),
    });
  }
  console.error("API v1 error:", e);
  return erreur(500, e.message || "Erreur interne");
}

async function authentifier(req) {
  const token = bearerToken(req);
  if (!token) return { error: erreur(401, "Jeton manquant : ajoute l'en-tête `Authorization: Bearer <jeton>`.") };
  const auth = await authFromToken(token);
  if (!auth) return { error: erreur(401, "Jeton invalide, ou aucune clé kie.ai configurée sur ce compte Planche.") };
  return { ctx: { apiKey: auth.apiKey, grsaiKey: auth.grsaiKey, token: auth.token } };
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function GET(req, { params }) {
  const { path = [] } = (await params) || {};
  const origin = new URL(req.url).origin;

  // Publics : la doc et le catalogue ne révèlent rien du compte.
  if (path.length === 0) return json(index(origin));
  if (path.length === 1 && path[0] === "models") return json({ ok: true, ...catalogue() });

  const { ctx, error } = await authentifier(req);
  if (error) return error;

  try {
    if (path.length === 1 && path[0] === "credits") {
      return json({ ok: true, credits: await getCredits(ctx) });
    }
    if (path.length === 2 && path[0] === "tasks") {
      return json(succes(versJson(await getTask(ctx, path[1]))));
    }
  } catch (e) {
    return versErreur(e);
  }
  return erreur(404, `Route inconnue : GET /api/v1/${path.join("/")}. Voir GET /api/v1.`);
}

export async function POST(req, { params }) {
  const { path = [] } = (await params) || {};
  const route = path.length === 1 ? ROUTES_POST[path[0]] : null;
  if (!route) return erreur(404, `Route inconnue : POST /api/v1/${path.join("/")}. Voir GET /api/v1.`);

  const { ctx, error } = await authentifier(req);
  if (error) return error;

  let body;
  try {
    body = await req.json();
  } catch {
    return erreur(400, "Corps JSON invalide.");
  }
  const parsed = z.object(route.shape).safeParse(body ?? {});
  if (!parsed.success) {
    return erreur(400, "Paramètres invalides.", {
      details: parsed.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
    });
  }

  try {
    return json(succes(versJson(await route.run(ctx, parsed.data))));
  } catch (e) {
    return versErreur(e);
  }
}
