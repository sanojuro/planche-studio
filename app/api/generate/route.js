import { NextResponse } from "next/server";
import { getApiKey, getGrsaiKey, MISSING_KEY_MSG } from "../../../lib/apiKey";
import { GRSAI_PREFIX, GRSAI_MISSING_KEY_MSG, grsaiCreate } from "../../../lib/grsai";

const CREATE_TASK_URL = "https://api.kie.ai/api/v1/jobs/createTask";
const MAX_BATCH = 8;

export async function POST(req) {
  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Corps de requête invalide." }, { status: 400 });
  }

  const { model, input, count = 1 } = body;

  // Les modèles « grsai/… » partent chez Grsai avec la clé Grsai du compte ;
  // tout le reste va chez kie.ai avec la clé kie.ai.
  const viaGrsai = typeof model === "string" && model.startsWith(GRSAI_PREFIX);
  const apiKey = viaGrsai ? getGrsaiKey(req) : getApiKey(req);
  if (!apiKey) {
    return NextResponse.json({ error: viaGrsai ? GRSAI_MISSING_KEY_MSG : MISSING_KEY_MSG }, { status: 401 });
  }

  // Le prompt n'est PAS universel : les retouches n'en ont pas. « Agrandir »
  // envoie {image_url, upscale_factor}, « Détourer » envoie {image}. Exiger un
  // prompt ici rejetait ces deux outils en 400 à chaque appel — ils n'ont
  // jamais fonctionné. On exige donc un modèle et une entrée non vide, et le
  // prompt seulement quand il n'y a pas d'image à traiter.
  const aUneEntree = input && typeof input === "object" && Object.keys(input).length > 0;
  const aUneImage = !!(input?.image_url || input?.image || input?.image_urls?.length);
  // La voix et la musique n'ont pas de `prompt` : ElevenLabs envoie `text`
  // (ou `dialogue`, un tableau, pour la V3), Gemini TTS envoie
  // `dialogue_turns`. Sans ce cas, ces modèles étaient rejetés en 400 par la
  // garde ci-dessous — ils n'ont jamais fonctionné.
  const aDuTexte = !!(
    input?.text?.trim() ||
    input?.dialogue?.length ||
    input?.dialogue_turns?.length
  );
  // Suno instrumental : `prompt` sert de paroles (chantées telles quelles) —
  // sans chant, il n'y a justement rien à chanter, donc rien à exiger ici.
  const musiqueInstrumentale = model === "ai-music-api/generate" && input?.instrumental === true;
  if (!model || !aUneEntree) {
    return NextResponse.json({ error: "Un modèle et des paramètres sont requis." }, { status: 400 });
  }
  if (!aUneImage && !aDuTexte && !musiqueInstrumentale && !input?.prompt?.trim()) {
    return NextResponse.json({ error: "Un prompt est requis." }, { status: 400 });
  }

  const n = Math.min(Math.max(parseInt(count, 10) || 1, 1), MAX_BATCH);

  const tasks = await Promise.all(
    Array.from({ length: n }, async () => {
      if (viaGrsai) return grsaiCreate(apiKey, model, input);
      try {
        const res = await fetch(CREATE_TASK_URL, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ model, input }),
        });
        const json = await res.json();
        if (json.code === 200 && json.data?.taskId) {
          return { taskId: json.data.taskId };
        }
        return { error: json.msg || `Erreur kie.ai (code ${json.code})` };
      } catch (e) {
        return { error: e.message || "Erreur réseau vers kie.ai" };
      }
    })
  );

  return NextResponse.json({ tasks });
}
