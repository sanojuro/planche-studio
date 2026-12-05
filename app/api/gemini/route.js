import { NextResponse } from "next/server";

// Apprentissage d'un style à partir d'une image de référence.
//
// L'utilisateur montre un visuel qui lui plaît — un avant/après, une slide de
// carrousel vue ailleurs. Gemini le REGARDE et en écrit un gabarit de prompt
// réutilisable, qui resservira pour tous ses produits suivants.
//
// Gemini ne génère jamais d'image ici : il en lit une et rend du texte. C'est
// ce qui garde la fonctionnalité gratuite — l'entrée image est facturée en
// jetons, inclus dans le palier gratuit ; c'est la *génération* d'images qui
// est payante. Les visuels restent produits par kie.ai.
//
// Vérifié sur ai.google.dev (août 2026) : tous les modèles Gemini acceptent des
// images en entrée, jusqu'à 20 Mo par requête en base64 inline.

const MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;

// Marge sous la limite des 20 Mo : le base64 gonfle de ~33 %, et le prompt
// système compte lui aussi dans le total.
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const TYPES_OK = ["image/png", "image/jpeg", "image/webp", "image/heic", "image/heif"];

const MISSING_KEY =
  "Clé Gemini manquante : ajoute-la dans les réglages du compte pour analyser une image.";

// Le piège de cette tâche : décrire l'image montrée. Ce qu'on veut, c'est la
// RECETTE qui permet de la refaire avec n'importe quel produit. D'où
// l'insistance sur le produit en variable et l'interdiction de reprendre le
// sujet de l'exemple.
const SYSTEM = `Tu analyses une image de référence et tu en écris un gabarit de prompt réutilisable, destiné à un outil de génération d'images produit.

Ce que tu dois extraire de l'image :
- le cadrage et la composition (plan, angle, place du produit, marges)
- la lumière (direction, dureté, température, ombres)
- la palette et les matières visibles
- le traitement d'ensemble (studio, lifestyle, contenu utilisateur, éditorial)
- s'il y a du texte : sa place et son style, jamais son contenu

Règles absolues :
- Tu écris une RECETTE, pas une description. Le produit de l'image d'exemple ne doit jamais apparaître : le gabarit servira pour d'autres produits. Écris « le produit » et rien d'autre.
- N'invente pas de marque, de nom, de slogan ni de chiffre.
- Tu écris en français, au présent, en décrivant un visuel : cadrage, lumière, matière, composition, ambiance. Jamais de promesse commerciale ni d'allégation sur un produit.
- Reste sous 120 mots : ce gabarit s'ajoute à des prompts existants, il ne les remplace pas.

Tu réponds uniquement par un objet JSON de la forme {"styleGuide":"...","resume":"..."} où "styleGuide" est le gabarit et "resume" une phrase courte décrivant le style retenu, pour affichage dans l'interface.`;

function messageErreur(status, corps) {
  const detail = String(corps?.error?.message || "");
  if (status === 400 && /API key not valid/i.test(detail)) return "Clé Gemini invalide.";
  if (status === 401 || status === 403) return "Clé Gemini refusée ou sans accès à ce modèle.";
  if (status === 429) return "Quota Gemini atteint. Réessaie dans quelques minutes.";
  if (status >= 500) return "Gemini est momentanément indisponible.";
  return detail || "L'analyse n'a pas abouti.";
}

// Un modèle qui répond autre chose que prévu ne doit jamais faire planter
// l'app : on valide la forme avant de rendre quoi que ce soit.
function extraireGabarit(json) {
  const brut = json?.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") || "";
  if (!brut.trim()) return null;

  let objet;
  try {
    objet = JSON.parse(brut);
  } catch {
    // Certains modèles encadrent le JSON d'un bloc de code malgré la consigne.
    const m = brut.match(/\{[\s\S]*\}/);
    if (!m) return null;
    try {
      objet = JSON.parse(m[0]);
    } catch {
      return null;
    }
  }

  const guide = String(objet?.styleGuide || "").trim();
  if (!guide) return null;
  return { styleGuide: guide, resume: String(objet?.resume || "").trim() };
}

export async function POST(req) {
  const key = req.headers.get("x-gemini-key")?.trim() || process.env.GEMINI_API_KEY || "";
  if (!key) return NextResponse.json({ error: MISSING_KEY }, { status: 401 });

  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Requête invalide." }, { status: 400 });
  }

  // L'image arrive en dataURL depuis le navigateur : on la découpe pour
  // n'envoyer que le base64 et son type déclaré.
  const dataUrl = String(body?.image || "");
  const m = /^data:([^;,]+);base64,(.+)$/s.exec(dataUrl);
  if (!m) {
    return NextResponse.json({ error: "Aucune image reçue." }, { status: 400 });
  }

  const mime = m[1].toLowerCase();
  const base64 = m[2];
  if (!TYPES_OK.includes(mime)) {
    return NextResponse.json(
      { error: "Format non accepté. Utilise du PNG, JPEG ou WebP." },
      { status: 400 }
    );
  }
  // Longueur du base64 → poids réel, sans décoder le contenu.
  if (Math.floor((base64.length * 3) / 4) > MAX_IMAGE_BYTES) {
    return NextResponse.json(
      { error: "Image trop lourde (12 Mo maximum)." },
      { status: 413 }
    );
  }

  const note = String(body?.note || "").trim();

  const requete = {
    systemInstruction: { parts: [{ text: SYSTEM }] },
    contents: [
      {
        role: "user",
        parts: [
          { inline_data: { mime_type: mime, data: base64 } },
          {
            text: note
              ? `Analyse cette image. Précision de l'utilisateur : « ${note} »`
              : "Analyse cette image et écris le gabarit réutilisable.",
          },
        ],
      },
    ],
    generationConfig: {
      // Sortie structurée native : plus fiable que d'espérer du JSON au milieu
      // de texte libre.
      responseMimeType: "application/json",
      // Peu de créativité : on veut une lecture fidèle de l'image, pas une
      // réinterprétation.
      temperature: 0.3,
    },
  };

  let res;
  try {
    res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(requete),
    });
  } catch (e) {
    return NextResponse.json(
      { error: e.message || "Impossible de joindre Gemini." },
      { status: 502 }
    );
  }

  const json = await res.json().catch(() => null);

  if (!res.ok) {
    // La clé ne repart jamais vers le navigateur, même dans un message d'erreur.
    return NextResponse.json({ error: messageErreur(res.status, json) }, { status: res.status });
  }

  const gabarit = extraireGabarit(json);
  if (!gabarit) {
    return NextResponse.json(
      { error: "Gemini n'a pas su lire cette image. Essaie-en une autre." },
      { status: 502 }
    );
  }

  return NextResponse.json({ ...gabarit, model: MODEL });
}
