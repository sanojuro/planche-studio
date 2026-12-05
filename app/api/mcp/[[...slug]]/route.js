import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
// Le MCP s'appuie sur le même catalogue que l'app : ajouter un modèle dans
// lib/models.js l'expose automatiquement ici, avec son schéma d'input.
import {
  IMAGE_MODELS,
  VIDEO_MODELS,
  SPEECH_MODELS,
  MUSIC_MODELS,
  TRANSFORMS,
} from "../../../../lib/models";
// Toute la logique kie.ai est partagée avec l'API REST (app/api/v1) : ce
// fichier ne fait que mettre les résultats en phrases pour l'agent.
import {
  PlancheError,
  authFromToken,
  getSupabaseAdmin,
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
  signUploadPath,
  safeUploadName,
  UPLOAD_LINK_TTL_MS,
  UPLOAD_LINK_MAX_BYTES,
  UPLOAD_MIME_BY_EXT,
  LIP_SYNC_MODEL_NAME,
  LIP_SYNC_CREDITS_PER_SECOND,
} from "../../../../lib/planche";

const listModels = (models) =>
  models.map((m) => `• ${m.name} — \`${m.id}\`${m.desc ? ` : ${m.desc}` : ""}`).join("\n");

// La voix et le style sont des paramètres à choix contraint (pas un simple
// numéro/texte libre) : sans les lister ici, l'agent appelant generate_speech
// / generate_music n'a aucun moyen de savoir quels identifiants sont valides.
//
// ElevenLabs (67 voix) et Gemini (30 voix) partagent le MÊME tableau entre
// leurs modèles respectifs (voir SPEECH_MODELS) — sans dédoublonnage, la
// liste complète aurait été répétée 3 fois pour ElevenLabs et 2 fois pour
// Gemini, pour un texte cinq fois plus long que nécessaire.
const listSpeechModels = (models) => {
  const dejaListees = new Map(); // tableau de voix (référence) -> nom du modèle qui l'a déjà listé
  return models
    .map((m) => {
      const voiceBlock = dejaListees.has(m.voices)
        ? `Voix : mêmes que ${dejaListees.get(m.voices)}`
        : (() => {
            dejaListees.set(m.voices, m.name);
            return `Voix (${m.voices.length}) : ${m.voices.map((v) => `${v.id} (${v.name})`).join(", ")}`;
          })();
      return `• ${m.name} — \`${m.id}\`${m.desc ? ` : ${m.desc}` : ""}\n  ${voiceBlock}`;
    })
    .join("\n");
};

const listMusicModels = (models) =>
  models
    .map(
      (m) =>
        `• ${m.name} — \`${m.id}\`${m.desc ? ` : ${m.desc}` : ""}\n  Styles : ${m.styles.join(", ")}`
    )
    .join("\n");

async function getMcpAuth(req, pathToken) {
  // Deux façons de présenter le jeton, dans cet ordre de préférence :
  //
  // 1. En-tête `Authorization: Bearer <token>` — ce que fait Claude Code et
  //    Claude Desktop quand on leur donne un en-tête personnalisé.
  //
  // 2. Segment de chemin `/api/mcp/<token>` — parce que l'ajout d'un
  //    connecteur personnalisé sur claude.ai (l'app web, celle que la plupart
  //    des utilisateurs emploient) ne propose PAS de champ pour un en-tête
  //    personnalisé : c'est une fonctionnalité en bêta réservée aux
  //    administrateurs d'organisation. Pour un compte personnel, la seule
  //    chose qu'on peut coller, c'est une URL.
  //
  //    On ne le met PAS en paramètre de requête (`?token=`) : la spec MCP
  //    l'interdit explicitement, précisément parce qu'une chaîne de requête
  //    finit dans les journaux d'accès. Un segment de chemin est le
  //    compromis pragmatique que documentent la plupart des serveurs MCP
  //    hébergés pour ce cas précis.
  const authHeader = req.headers.get("authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim() || pathToken || "";
  return authFromToken(token);
}

const texte = (text) => ({ content: [{ type: "text", text }] });
const NON_CONNECTE = texte("Connecte-toi à ton compte Planche d'abord.");
const ctxDe = (extra) => ({
  apiKey: extra.authInfo?._kieApiKey,
  grsaiKey: extra.authInfo?._grsaiKey,
  token: extra.authInfo?._mcpToken,
});

// Toute PlancheError devient un message texte pour l'agent (avec le taskId
// quand il y en a un, pour kie.ai/logs) ; le reste remonte tel quel.
function enTexte(e) {
  if (!(e instanceof PlancheError)) throw e;
  return texte(e.taskId ? `${e.message}\ntaskId : ${e.taskId} — consultable sur kie.ai/logs.` : e.message);
}

// L'image en bloc `image` (aperçu dans la conversation) + le lien texte.
async function blocsImage(url, legende) {
  const content = [];
  try {
    const imgRes = await fetch(url);
    const buf = await imgRes.arrayBuffer();
    content.push({
      type: "image",
      data: Buffer.from(buf).toString("base64"),
      mimeType: imgRes.headers.get("content-type") || "image/png",
    });
  } catch {
    content.push({ type: "text", text: `Image : ${url}` });
  }
  content.push({ type: "text", text: legende });
  return { content };
}

// `origin` sert à construire une URL absolue vers notre propre icône : la
// spec MCP (depuis la version de protocole 2025-11-25) permet à un serveur de
// déclarer un logo dans `serverInfo.icons`, mais claude.ai ne l'affiche pas
// encore pour les connecteurs personnalisés — c'est un manque reconnu par
// Anthropic elle-même (issue anthropics/claude-ai-mcp #152), pas une erreur
// de notre côté. Le déclarer ici ne coûte rien et ne change rien tant que ce
// n'est pas lu ; le jour où ça l'est, le logo apparaît sans autre changement.
function createMcpServer(origin) {
  const server = new McpServer({
    name: "Planche",
    version: "1.0.0",
    description: "Génère des images, vidéos, voix, musique et lip sync IA via kie.ai, avec tes propres crédits.",
    websiteUrl: origin,
    ...(origin
      ? { icons: [{ src: `${origin}/icon.svg`, mimeType: "image/svg+xml" }] }
      : {}),
  });

  server.tool(
    "list_models",
    "Liste tous les modèles disponibles dans Planche (images, vidéos, voix, musique) et les retouches, avec leur identifiant exact à passer aux autres outils.",
    {},
    async (_args, extra) =>
      texte(
        `**Images (${IMAGE_MODELS.length})**\n${listModels(IMAGE_MODELS)}\n` +
          (ctxDe(extra).grsaiKey
            ? `Les modèles « · Grsai » utilisent ta clé Grsai.\n\n`
            : `Les modèles « · Grsai » demandent une clé Grsai (avatar → Clé API Grsai dans l'app Planche) : sans elle ils échouent.\n\n`) +
          `**Vidéos (${VIDEO_MODELS.length})**\n${listModels(VIDEO_MODELS)}\n\n` +
          `**Voix (${SPEECH_MODELS.length})**\n${listSpeechModels(SPEECH_MODELS)}\n\n` +
          `**Musique (${MUSIC_MODELS.length})**\n${listMusicModels(MUSIC_MODELS)}\n\n` +
          `**Lip sync (outil lip_sync)**\n• ${LIP_SYNC_MODEL_NAME} — vidéo + audio → vidéo synchronisée, ${LIP_SYNC_CREDITS_PER_SECOND} crédits/s (~$0.04/s)\n\n` +
          `**Retouches**\n${TRANSFORMS.map((t) => `• ${t.name} — \`${t.key}\``).join("\n")}`
      )
  );

  server.tool(
    "generate_image",
    `Génère une image IA via Planche. Attend jusqu'à ~45 s : si l'image est prête, elle est renvoyée directement ; sinon (modèles lents comme GPT Image Pro) l'outil renvoie un task_id — appelle alors check_task avec ce task_id (ça marche aussi pour les images). Pour partir d'un fichier local, N'ENCODE PAS l'image en base64 : appelle d'abord create_upload_url, envoie le fichier avec curl, puis passe l'URL obtenue dans reference_urls (image_base64 ne convient que pour de toutes petites images). Appelle list_models pour les ${IMAGE_MODELS.length} identifiants disponibles.`,
    imageShape,
    async (args, extra) => {
      const ctx = ctxDe(extra);
      if (!ctx.apiKey) {
        return texte("Connecte-toi à ton compte Planche d'abord. Va sur l'app, connecte-toi et configure ta clé API kie.ai.");
      }
      try {
        const r = await generateImage(ctx, args, { waitMs: 45000 });
        if (r.pending) {
          return texte(
            `Génération lancée avec ${r.model.name} (tâche : ${r.taskId}) mais pas encore prête.\n` +
              `Appelle check_task avec task_id="${r.taskId}" pour récupérer l'image dès qu'elle est terminée — elle rejoindra aussi la galerie Planche. Si la tâche reste en « generating » plus de 10 minutes, relance la génération : c'est un blocage côté fournisseur, une nouvelle tâche aboutit en général en 2 minutes.`
          );
        }
        return blocsImage(
          r.urls[0],
          `Image générée avec ${r.model.name}.${r.credits ? ` Crédits utilisés : ${r.credits}` : ""}\n` +
            (r.referenceIgnored
              ? `⚠️ ${r.model.name} n'accepte pas d'image de référence — celle fournie a été ignorée, l'image ci-dessus part du prompt seul.\n`
              : "") +
            `URL (expire dans 14 jours) : ${r.urls[0]}`
        );
      } catch (e) {
        return enTexte(e);
      }
    }
  );

  server.tool(
    "generate_video",
    `Lance une génération vidéo IA via Planche et renvoie tout de suite un task_id — ne bloque PAS jusqu'au résultat (une vidéo prend souvent plusieurs minutes). Utilise ensuite check_task avec ce task_id pour suivre l'avancement et récupérer le résultat. Accepte une image de départ. Appelle list_models pour les ${VIDEO_MODELS.length} identifiants disponibles.`,
    videoShape,
    async (args, extra) => {
      const ctx = ctxDe(extra);
      if (!ctx.apiKey) return NON_CONNECTE;
      // Ne PAS attendre ici. Une vidéo peut prendre plusieurs minutes, et
      // rien ne garantit que le client MCP (Claude) laisse un appel d'outil
      // tourner aussi longtemps : check_task va chercher le résultat
      // séparément, à rappeler par l'agent lui-même le temps qu'il faut.
      try {
        const r = await startVideo(ctx, args);
        return texte(
          `Génération vidéo lancée avec ${r.model.name} (tâche : ${r.taskId}).\n` +
            `Une vidéo prend souvent plusieurs minutes. Appelle check_task avec task_id="${r.taskId}" pour suivre l'avancement et récupérer le résultat dès qu'il est prêt — elle rejoindra aussi la galerie Planche.`
        );
      } catch (e) {
        return enTexte(e);
      }
    }
  );

  server.tool(
    "generate_speech",
    `Convertit du texte en voix off (text-to-speech) via Planche. Appelle list_models pour les ${SPEECH_MODELS.length} identifiants de modèles et leurs voix disponibles.`,
    speechShape,
    async (args, extra) => {
      const ctx = ctxDe(extra);
      if (!ctx.apiKey) return NON_CONNECTE;
      try {
        const r = await generateSpeech(ctx, args);
        // Pas de bloc `audio` (base64) : un TTS de quelques phrases peut déjà
        // représenter des millions de caractères une fois encodé — juste le
        // lien, comme generate_video/generate_music.
        return texte(
          `Voix générée avec ${r.model.name} (voix : ${r.voice.name}).` +
            `${r.credits ? ` Crédits utilisés : ${r.credits}` : ""}\n` +
            `URL (expire dans 14 jours) : ${r.urls[0]}`
        );
      } catch (e) {
        return enTexte(e);
      }
    }
  );

  server.tool(
    "generate_music",
    `Lance une génération musicale via Planche/Suno et renvoie tout de suite un task_id — ne bloque PAS jusqu'au résultat (ça prend souvent plusieurs minutes). Utilise ensuite check_task avec ce task_id pour suivre l'avancement et récupérer le résultat. Si instrumental=false, "prompt" est chanté TEL QUEL (ce sont les paroles, pas un thème que Suno développerait) — écris-le en conséquence. Peut rendre plusieurs pistes par appel. Appelle list_models pour les styles et langues suggérés.`,
    musicShape,
    async (args, extra) => {
      const ctx = ctxDe(extra);
      if (!ctx.apiKey) return NON_CONNECTE;
      try {
        const r = await startMusic(ctx, args);
        return texte(
          `Génération musicale lancée avec ${r.model.name} (style : ${r.style}${r.instrumental ? ", instrumentale" : ""}, tâche : ${r.taskId}).\n` +
            `Ça peut prendre plusieurs minutes. Appelle check_task avec task_id="${r.taskId}" pour suivre l'avancement et récupérer le résultat dès qu'il est prêt — elle rejoindra aussi la galerie Planche.`
        );
      } catch (e) {
        return enTexte(e);
      }
    }
  );

  server.tool(
    "lip_sync",
    `Synchronise les lèvres d'une vidéo existante sur un nouvel audio (lip sync vidéo → vidéo, Volcengine/ByteDance). Fournis la vidéo (video_url ou video_base64) et la voix (audio_url ou audio_base64) — pour faire parler la personne sur un texte, génère d'abord la voix avec generate_speech puis passe son URL en audio_url. La vidéo de sortie dure autant que l'audio : la vidéo source est coupée si elle est plus longue, bouclée si elle est plus courte. Coût : ${LIP_SYNC_CREDITS_PER_SECOND} crédits kie.ai par seconde d'audio (~$0.04/s, soit ~$0.40 pour 10 s). Relance automatiquement si le service est saturé (jusqu’à ~1 min), puis renvoie la vidéo si elle est déjà prête, sinon un task_id à suivre avec check_task.`,
    lipSyncShape,
    async (args, extra) => {
      const ctx = ctxDe(extra);
      if (!ctx.apiKey) return NON_CONNECTE;
      try {
        const r = await lipSync(ctx, args);
        if (r.status === "done") {
          return texte(
            `Lip sync terminé.${r.credits ? ` Crédits utilisés : ${r.credits}` : ""}\n` +
              `Vidéo (expire dans 14 jours) : ${r.urls[0]}`
          );
        }
        return texte(
          `Lip sync lancé (mode ${r.mode}, tâche : ${r.taskId}).\n` +
            `Coût estimé : ${LIP_SYNC_CREDITS_PER_SECOND} crédits par seconde d'audio.\n` +
            `Appelle check_task avec task_id="${r.taskId}" pour récupérer la vidéo — elle rejoindra aussi la galerie Planche.`
        );
      } catch (e) {
        if (e instanceof PlancheError && e.busy && e.attempts) {
          return texte(`${e.message}\nRéessaie lip_sync dans quelques minutes avec les mêmes paramètres.`);
        }
        return enTexte(e);
      }
    }
  );

  server.tool(
    "check_task",
    "Vérifie l'état d'une tâche lancée par generate_video, generate_music, lip_sync, ou generate_image quand celui-ci n'a pas fini à temps et a renvoyé un task_id (une vidéo ou une chanson peut prendre plusieurs minutes). Pour une image terminée, renvoie l'aperçu et le lien. Un seul relevé instantané — si c'est encore en cours, rappelle cet outil toi-même dans quelques secondes avec le même task_id. Une fois terminé, le résultat rejoint automatiquement la galerie Planche.",
    {
      task_id: z.string().describe("Identifiant de tâche renvoyé par generate_image, generate_video, generate_music ou lip_sync"),
      // Facultatifs depuis que le type, le prompt et le modèle sont retrouvés
      // dans la tâche kie.ai elle-même — gardés pour les agents qui les
      // passent encore, et pour corriger une légende au besoin.
      type: z.enum(["video", "music"]).optional().describe("Facultatif — déduit automatiquement de la tâche."),
      prompt: z.string().optional().describe("Facultatif — légende dans la galerie Planche (sinon le prompt d'origine)."),
      model_name: z.string().optional().describe("Facultatif — déduit automatiquement de la tâche."),
      model_id: z.string().optional().describe("Facultatif — déduit automatiquement de la tâche."),
    },
    async ({ task_id, type, prompt, model_name, model_id }, extra) => {
      const ctx = ctxDe(extra);
      if (!ctx.apiKey) return NON_CONNECTE;
      let r;
      try {
        r = await getTask(ctx, task_id, { type, prompt, modelName: model_name, modelId: model_id });
      } catch (e) {
        return enTexte(e);
      }

      if (r.state === "success") {
        if (!r.urls.length) {
          // Plutôt que « rien trouvé » sans plus d'info : la réponse brute de
          // kie.ai permet de corriger `extractResultUrls` sans deviner.
          return texte(
            `Tâche terminée (crédits débités), mais aucune URL reconnue dans la réponse kie.ai.\nRéponse brute : ${r.raw || "(vide)"}\ntaskId : ${task_id} — consultable sur kie.ai/logs.`
          );
        }
        // Une image terminée s'affiche comme avec generate_image.
        if (r.model?.id && (String(r.model.id).startsWith("grsai/") || IMAGE_MODELS.some((m) => m.id === r.model.id))) {
          return blocsImage(
            r.urls[0],
            `Terminé.${r.credits ? ` Crédits utilisés : ${r.credits}` : ""}\n` +
              r.urls.map((u, i) => `Image ${i + 1} (expire dans 14 jours) : ${u}`).join("\n")
          );
        }
        // La spec MCP n'a pas de bloc `video` (seulement `text`, `image`,
        // `audio`) : le lien texte reste le format le plus sûr ici.
        return texte(
          `Terminé.${r.credits ? ` Crédits utilisés : ${r.credits}` : ""}\n` +
            r.urls
              .map((u, i) => {
                const dur = r.durations?.[i] ? ` (${Math.round(r.durations[i])} s)` : "";
                return `Résultat ${i + 1}${dur} (expire dans 14 jours) : ${u}`;
              })
              .join("\n")
        );
      }
      if (r.state === "fail") {
        return texte(
          `Échec : ${r.error}${r.failCode ? ` (code ${r.failCode})` : ""}\ntaskId : ${task_id} — consultable sur kie.ai/logs.` +
            (r.busy ? "\nC'est une saturation passagère du fournisseur, pas un problème de fichier : relance la même génération dans une minute." : "")
        );
      }
      return texte(
        `Encore en cours (${r.kieState}${r.progress ? `, ${r.progress}%` : ""}). Rappelle check_task avec le même task_id dans quelques secondes. Si ça dure plus de 10 minutes, la tâche est probablement bloquée côté fournisseur : relance la génération.`
      );
    }
  );

  server.tool(
    "create_upload_url",
    `Prépare l'envoi d'un fichier LOCAL (image à retoucher, pub concurrente, photo produit…) sans jamais le passer dans ta requête : renvoie une adresse d'envoi temporaire (valable ${UPLOAD_LINK_TTL_MS / 60000} min, ${UPLOAD_LINK_MAX_BYTES / 1024 / 1024} Mo max). Envoie ensuite le fichier avec ton terminal : curl -sS -T /chemin/image.png "<upload_url>" — la réponse JSON contient l'URL publique à passer dans reference_urls (generate_image), image_url (edit_image), first_frame_url, video_url ou audio_url. Un appel par fichier ; les envois d'un lot peuvent se faire en parallèle. Extensions : png, jpg, jpeg, webp, gif, mp3, wav, mp4.`,
    {
      filename: z.string().describe("Nom du fichier avec son extension, ex. pub-concurrent-1.png"),
    },
    async ({ filename }, extra) => {
      const ctx = ctxDe(extra);
      const userId = extra.authInfo?._userId;
      if (!ctx.apiKey || !userId) return NON_CONNECTE;
      const name = safeUploadName(filename);
      const ext = name.split(".").pop().toLowerCase();
      if (!UPLOAD_MIME_BY_EXT[ext]) {
        return texte(`Extension « .${ext} » non prise en charge. Utilise : ${Object.keys(UPLOAD_MIME_BY_EXT).join(", ")}.`);
      }
      const uploadUrl = `${origin}/api/mcp-upload/${signUploadPath(ctx.apiKey, userId, name)}`;
      return texte(
        `Adresse d'envoi prête (valable ${UPLOAD_LINK_TTL_MS / 60000} min, ${UPLOAD_LINK_MAX_BYTES / 1024 / 1024} Mo max) :\n` +
          `upload_url : ${uploadUrl}\n\n` +
          `Envoie le fichier depuis le terminal :\ncurl -sS -T "/chemin/vers/${name}" "${uploadUrl}"\n\n` +
          `La réponse JSON contient {"url": "..."} : c'est l'URL publique à utiliser (expire dans ~3 jours).`
      );
    }
  );

  server.tool(
    "edit_image",
    "Retouche une image existante : agrandir (upscale 2× ou 4×) ou détourer le fond. Prend l'URL d'une image et renvoie la version retouchée.",
    editImageShape,
    async (args, extra) => {
      const ctx = ctxDe(extra);
      if (!ctx.apiKey) return NON_CONNECTE;
      try {
        const r = await editImage(ctx, args);
        // Même traitement que generate_image : l'aperçu en plus du lien.
        return blocsImage(
          r.urls[0],
          `${r.transform.name} terminé.${r.credits ? ` Crédits utilisés : ${r.credits}` : ""}\nURL (expire dans 14 jours) : ${r.urls[0]}`
        );
      } catch (e) {
        return enTexte(e);
      }
    }
  );

  server.tool(
    "check_credits",
    "Vérifie le solde de crédits kie.ai restants sur le compte Planche.",
    {},
    async (_args, extra) => {
      const ctx = ctxDe(extra);
      if (!ctx.apiKey) return NON_CONNECTE;
      try {
        return texte(`Crédits restants : ${await getCredits(ctx)}`);
      } catch (e) {
        return enTexte(e);
      }
    }
  );

  server.tool(
    "list_workflows",
    "Liste les workflows Planche déjà enregistrés sur ce compte — des chaînes de génération à nœuds, visibles et modifiables dans l'onglet Workflows du site (voir aussi create_workflow).",
    {},
    async (_args, extra) => {
      const userId = extra.authInfo?._userId;
      if (!userId) {
        return { content: [{ type: "text", text: "Connecte-toi à ton compte Planche d'abord." }] };
      }
      const sb = getSupabaseAdmin();
      if (!sb) return { content: [{ type: "text", text: "Supabase non configuré côté serveur." }] };

      const { data, error } = await sb.rpc("list_mcp_workflows", { p_user_id: userId });
      if (error) return { content: [{ type: "text", text: `Erreur : ${error.message}` }] };
      if (!data?.length) return { content: [{ type: "text", text: "Aucun workflow enregistré pour l'instant." }] };

      const lignes = data.map((w) => {
        const kinds = Array.from(new Set((w.graph?.nodes || []).map((n) => n.type)));
        return `• ${w.name} — \`${w.id}\` (${kinds.join(" → ") || "vide"})`;
      });
      return { content: [{ type: "text", text: lignes.join("\n") }] };
    }
  );

  // Voix et Musique n'ont aucune entrée de référence média dans le catalogue
  // (maxRefs: 0, pas de i2iId/i2vId) — même règle que côté canvas
  // (app/components/workflow/kinds.js) : une étape de ce type ne peut donc
  // recevoir le résultat d'AUCUNE étape précédente, seulement son propre
  // prompt. Dupliquée ici plutôt qu'importée : ce fichier tourne côté
  // serveur, kinds.js définit des icônes React pensées pour le navigateur.
  const WORKFLOW_STEP_HAS_TARGET = { image: true, video: true, speech: false, music: false };

  server.tool(
    "create_workflow",
    "Crée (ou remplace, si le nom existe déjà) un workflow Planche : une chaîne de génération à nœuds, visible et modifiable dans l'onglet Workflows du site (section réservée au compte propriétaire). Une ligne d'entrée = une exécution du batch ; chaque étape utilise {input} dans son prompt pour recevoir la valeur de la ligne. Les étapes s'enchaînent dans l'ordre donné, le résultat de chacune nourrissant la suivante — sauf voix/musique, qui ne peuvent RECEVOIR aucun résultat précédent (le catalogue kie.ai ne le permet pas) : place-les seulement en première étape, ou juste avant la sortie. N'exécute rien : le bouton Lancer arrive dans une prochaine version.",
    {
      name: z.string().describe("Nom du workflow, affiché dans la liste « Charger » du site"),
      input_lines: z
        .array(z.string())
        .min(1)
        .describe("Une valeur par ligne du batch (ex. noms de produits, un par génération) — devient le nœud Entrée"),
      steps: z
        .array(
          z.object({
            kind: z.enum(["image", "video", "speech", "music"]),
            model: z.string().optional().describe("Identifiant exact du modèle (voir list_models) — sinon un modèle par défaut est choisi"),
            prompt: z.string().describe("Prompt de l'étape — utilise {input} pour la valeur de la ligne"),
            ratio: z.string().optional().describe("Format (image/vidéo uniquement), ex. 1:1, 16:9 — sinon celui par défaut du modèle"),
          })
        )
        .min(1)
        .describe("Étapes de génération, dans l'ordre d'exécution voulu"),
      output_folder: z
        .string()
        .optional()
        .describe("Nom du Dossier Planche où ranger le résultat final — créé s'il n'existe pas encore. Omis = pas de nœud Sortie."),
    },
    async ({ name, input_lines, steps, output_folder }, extra) => {
      const userId = extra.authInfo?._userId;
      if (!userId) {
        return { content: [{ type: "text", text: "Connecte-toi à ton compte Planche d'abord." }] };
      }
      const sb = getSupabaseAdmin();
      if (!sb) return { content: [{ type: "text", text: "Supabase non configuré côté serveur." }] };

      for (let i = 1; i < steps.length; i++) {
        if (!WORKFLOW_STEP_HAS_TARGET[steps[i].kind]) {
          return {
            content: [
              {
                type: "text",
                text: `Étape ${i + 1} (${steps[i].kind}) ne peut pas recevoir le résultat de l'étape précédente — seules image et vidéo le peuvent. Place ${steps[i].kind} en première étape, ou juste avant la sortie.`,
              },
            ],
          };
        }
      }

      const CATALOGS = { image: IMAGE_MODELS, video: VIDEO_MODELS, speech: SPEECH_MODELS, music: MUSIC_MODELS };
      let seq = 0;
      const nid = (p) => `${p}-${Date.now().toString(36)}-${seq++}`;

      const nodes = [];
      const edges = [];
      let x = 40;
      const y = 160;
      const STEP_X = 340;

      const sourceId = nid("source");
      nodes.push({ id: sourceId, type: "source", position: { x, y }, data: { text: input_lines.join("\n") } });
      let prevId = sourceId;
      x += STEP_X;

      for (const step of steps) {
        const catalog = CATALOGS[step.kind];
        const model = (step.model && catalog.find((m) => m.id === step.model)) || catalog[0];
        const id = nid(step.kind);
        nodes.push({
          id,
          type: step.kind,
          position: { x, y },
          data: { modelId: model.id, promptTemplate: step.prompt, ...(step.ratio ? { ratio: step.ratio } : {}) },
        });
        edges.push({ id: nid("edge"), source: prevId, target: id, type: "addOn" });
        prevId = id;
        x += STEP_X;
      }

      if (output_folder) {
        const { data: folderId, error: folderError } = await sb.rpc("get_or_create_mcp_folder", {
          p_user_id: userId,
          p_name: output_folder,
        });
        if (folderError) {
          return { content: [{ type: "text", text: `Impossible de créer/trouver le dossier « ${output_folder} » : ${folderError.message}` }] };
        }
        const outId = nid("output");
        nodes.push({ id: outId, type: "output", position: { x, y }, data: folderId ? { folderId } : {} });
        edges.push({ id: nid("edge"), source: prevId, target: outId, type: "addOn" });
      }

      // Un workflow déjà créé sous ce nom par Claude est mis à jour plutôt que
      // dupliqué — mais un homonyme créé depuis le canvas web (id différent)
      // n'est jamais touché.
      const { data: existing } = await sb.rpc("list_mcp_workflows", { p_user_id: userId });
      const already = existing?.find((w) => w.name === name && w.id.startsWith("wf-mcp-"));
      const wfId = already?.id || `wf-mcp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

      const { error: saveError } = await sb.rpc("upsert_mcp_workflow", {
        p_user_id: userId,
        p_id: wfId,
        p_name: name,
        p_graph: { nodes, edges },
      });
      if (saveError) {
        return { content: [{ type: "text", text: `Erreur d'enregistrement : ${saveError.message}` }] };
      }

      return {
        content: [
          {
            type: "text",
            text: `Workflow « ${name} » ${already ? "mis à jour" : "créé"} avec ${steps.length} étape${steps.length > 1 ? "s" : ""} sur ${input_lines.length} ligne${input_lines.length > 1 ? "s" : ""}${output_folder ? ` → dossier « ${output_folder} »` : ""}. Visible dans Planche, onglet Workflows → Charger.`,
          },
        ],
      };
    }
  );

  return server;
}

// CORS : sans ça, tout client qui parle au serveur depuis un navigateur (le
// MCP Inspector, un outil de débogage, un futur client web) échoue dès le
// préflight OPTIONS, que Next.js refuse par défaut faute d'un gestionnaire
// explicite. Reprend exactement les en-têtes que l'exemple officiel du SDK
// déclare nécessaires pour ce transport.
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, mcp-session-id, Last-Event-ID, mcp-protocol-version",
  "Access-Control-Expose-Headers": "mcp-session-id, mcp-protocol-version",
};

function avecCors(res) {
  for (const [k, v] of Object.entries(CORS_HEADERS)) res.headers.set(k, v);
  return res;
}

export async function OPTIONS() {
  return avecCors(new Response(null, { status: 204 }));
}

// Segment de chemin optionnel : `/api/mcp` seul (params.slug absent) marche
// exactement comme avant, `/api/mcp/<token>` (params.slug = [token]) ajoute
// le jeton dans l'URL elle-même. Next 15 : `params` est une promesse.
export async function POST(req, { params }) {
  try {
    const { slug } = (await params) || {};
    const auth = await getMcpAuth(req, slug?.[0]);

    const server = createMcpServer(new URL(req.url).origin);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    await server.connect(transport);

    const response = await transport.handleRequest(req, {
      authInfo: {
        _kieApiKey: auth?.apiKey,
        _userId: auth?.userId,
        _mcpToken: auth?.token,
        _grsaiKey: auth?.grsaiKey,
      },
    });

    return avecCors(response);
  } catch (e) {
    console.error("MCP error:", e);
    return avecCors(
      new Response(
        JSON.stringify({ jsonrpc: "2.0", error: { code: -32603, message: e.message }, id: null }),
        { status: 500, headers: { "Content-Type": "application/json" } }
      )
    );
  }
}

export async function GET(req) {
  // Un vrai client Streamable HTTP envoie systématiquement cet en-tête pour
  // ouvrir le flux SSE de messages serveur→client (voir le SDK client :
  // `headers.set('Accept', 'text/event-stream')`). En mode sans état — un
  // serveur sans instance persistante entre les requêtes, ce que Vercel
  // impose — ce flux ne pourrait jamais rien recevoir : le laisser s'ouvrir
  // bloquerait la fonction indéfiniment pour rien. Le 405 est prévu par la
  // spec pour dire « ce serveur n'offre pas de flux permanent », et le SDK
  // client le traite déjà comme un cas normal, pas une erreur.
  //
  // Une requête SANS cet en-tête n'est pas un client MCP en train de causer :
  // c'est quelqu'un qui ouvre l'URL dans un navigateur pour vérifier qu'elle
  // répond. On lui renvoie un résumé lisible plutôt qu'un 405 sec.
  const accept = req.headers.get("accept") || "";
  if (accept.includes("text/event-stream")) {
    return avecCors(new Response(null, { status: 405 }));
  }
  const origin = new URL(req.url).origin;
  return avecCors(
    new Response(
      JSON.stringify({
        name: "Planche",
        version: "1.0.0",
        description: "Génère des images, vidéos, voix et musique IA directement depuis Claude. Connecte-toi avec ton compte Planche pour utiliser tes crédits kie.ai.",
        websiteUrl: origin,
        icons: [{ src: `${origin}/icon.svg`, mimeType: "image/svg+xml" }],
        capabilities: { tools: {} },
      }),
      { headers: { "Content-Type": "application/json" } }
    )
  );
}

export async function DELETE() {
  return avecCors(new Response(null, { status: 405 }));
}
