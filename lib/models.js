// Catalogue des modèles kie.ai — IDs, schémas d'input et tarifs relevés sur
// docs.kie.ai + kie.ai/pricing (août 2026).
//
// Chaque modèle porte :
//   - les options exposées dans l'UI (aspectRatios / resolutions / durations / modes)
//   - `cost(o)`       : crédits kie.ai pour UNE génération
//   - `buildInput(o)` : l'objet `input` exact attendu par jobs/createTask
//
// Les schémas ne sont PAS uniformes d'un modèle à l'autre (image_urls vs
// input_urls vs image_input, aspect_ratio vs image_size, resolution vs quality,
// sound vs generate_audio…), d'où le builder par modèle.
//
// `cost` reste une estimation : kie.ai renvoie `creditsConsumed` sur chaque
// tâche terminée et l'app mémorise le vrai coût par costKey().

export const MODE_LABELS = { std: "Standard", pro: "Pro", "4K": "4K" };

// Ratios acceptés par les modèles Gemini/Nano Banana (liste longue)
const NB_RATIOS = [
  "auto", "1:1", "2:3", "3:2", "1:4", "4:1", "3:4", "4:3",
  "4:5", "5:4", "1:8", "8:1", "9:16", "16:9", "21:9",
];
const SEEDREAM_RATIOS = ["1:1", "4:3", "3:4", "16:9", "9:16", "2:3", "3:2", "21:9"];
const FLUX_RATIOS = ["1:1", "4:3", "3:4", "16:9", "9:16", "3:2", "2:3"];
const QWEN_RATIOS = ["1:1", "3:2", "2:3", "4:3", "3:4", "16:9", "9:16", "21:9"];
// Qwen Image 2.1 n'accepte pas 21:9 (ni `auto` en texte→image), contrairement
// à la génération Qwen 3.0.
const QWEN_21_RATIOS = ["1:1", "3:2", "2:3", "4:3", "3:4", "16:9", "9:16"];
const GROK_RATIOS = ["1:1", "2:3", "3:2", "16:9", "9:16"];

// Durées entières de a à b (en secondes, format string pour l'UI)
const secs = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => String(a + i));

// Prix « par seconde » → coût total
const perSec = (map) => (o) => (map[o.resolution] ?? 10) * Number(o.duration || 5);

/* ==========================================================================
   IMAGES
   ========================================================================== */

export const IMAGE_MODELS = [
  {
    // Sorti le 8 septembre 2026 : plus net, édition plus précise et plus
    // rapide que GPT Image 2 (benchmarks kie.ai à l'appui). Deux variantes
    // côté kie.ai, pas un simple réglage de qualité — donc deux entrées de
    // catalogue, comme Nano Banana / Nano Banana Pro. « Flare » est la
    // variante par défaut (plus rapide, moins chère) ; voir l'entrée
    // « GPT Image 2.5 Pro » ci-dessous pour « Sunburst », la variante
    // premium.
    id: "gpt-image-2-5-flare-text-to-image",
    i2iId: "gpt-image-2-5-flare-image-to-image",
    name: "GPT Image 2.5",
    desc: "Plus net et plus rapide, édition plus précise",
    vendor: "OpenAI",
    badge: "GPT",
    tag: "NEW",
    aspectRatios: [
      "auto", "1:1", "3:2", "2:3", "4:3", "3:4", "16:9", "9:16", "21:9",
      "27:16", "16:27", "9:8", "8:9",
    ],
    resolutions: ["1K", "2K", "4K"],
    maxRefs: 16,
    cost: (o) => ({ "1K": 6, "2K": 10, "4K": 16 }[o.resolution] ?? 6),
    buildInput: (o) => ({
      prompt: o.prompt,
      aspect_ratio: o.ratio,
      resolution: o.resolution,
      ...(o.refs.length ? { input_urls: o.refs.slice(0, 16) } : {}),
    }),
  },
  {
    // « Sunburst » sur kie.ai : rendu plus abouti, plus de contrôle sur les
    // éditions répétées — pensé pour les visuels de campagne/production
    // plutôt que le prototypage rapide. Tarif vérifié sur kie.ai/pricing
    // (14/09/2026) : identique à Flare (6/10/16), pas 1,5× comme estimé
    // dans une version précédente de ce fichier faute de tarif publié à
    // l'époque — corrigé après vérification directe de la grille.
    id: "gpt-image-2-5-sunburst-text-to-image",
    i2iId: "gpt-image-2-5-sunburst-image-to-image",
    name: "GPT Image 2.5 Pro",
    desc: "Rendu premium, contrôle plus fin sur les éditions",
    vendor: "OpenAI",
    badge: "GPT",
    tag: "PREMIUM",
    aspectRatios: [
      "auto", "1:1", "3:2", "2:3", "4:3", "3:4", "16:9", "9:16", "21:9",
      "27:16", "16:27", "9:8", "8:9",
    ],
    resolutions: ["1K", "2K", "4K"],
    maxRefs: 16,
    cost: (o) => ({ "1K": 6, "2K": 10, "4K": 16 }[o.resolution] ?? 6),
    buildInput: (o) => ({
      prompt: o.prompt,
      aspect_ratio: o.ratio,
      resolution: o.resolution,
      ...(o.refs.length ? { input_urls: o.refs.slice(0, 16) } : {}),
    }),
  },
  {
    id: "gpt-image-2-text-to-image",
    i2iId: "gpt-image-2-image-to-image",
    name: "GPT Image 2",
    desc: "Images 4K, rendu de texte quasi parfait",
    vendor: "OpenAI",
    badge: "GPT",
    aspectRatios: ["auto", "1:1", "3:2", "2:3", "4:3", "3:4", "16:9", "9:16", "21:9"],
    resolutions: ["1K", "2K", "4K"],
    maxRefs: 16,
    cost: (o) => ({ "1K": 6, "2K": 10, "4K": 16 }[o.resolution] ?? 6),
    buildInput: (o) => ({
      prompt: o.prompt,
      aspect_ratio: o.ratio,
      resolution: o.resolution,
      ...(o.refs.length ? { input_urls: o.refs.slice(0, 16) } : {}),
    }),
  },
  {
    id: "nano-banana-pro",
    name: "Nano Banana Pro",
    desc: "Le meilleur modèle 4K de Google",
    vendor: "Google",
    badge: "PRO",
    aspectRatios: ["auto", "1:1", "3:2", "2:3", "4:3", "3:4", "4:5", "5:4", "16:9", "9:16", "21:9"],
    resolutions: ["1K", "2K", "4K"],
    maxRefs: 14,
    cost: (o) => (o.resolution === "4K" ? 24 : 18),
    buildInput: (o) => ({
      prompt: o.prompt,
      aspect_ratio: o.ratio,
      resolution: o.resolution,
      output_format: "png",
      ...(o.refs.length ? { image_input: o.refs.slice(0, 14) } : {}),
    }),
  },
  {
    id: "nano-banana-2",
    name: "Nano Banana 2",
    desc: "Qualité Pro à la vitesse Flash",
    vendor: "Google",
    badge: "NB2",
    aspectRatios: NB_RATIOS,
    resolutions: ["1K", "2K", "4K"],
    maxRefs: 14,
    cost: (o) => ({ "1K": 8, "2K": 12, "4K": 18 }[o.resolution] ?? 8),
    buildInput: (o) => ({
      prompt: o.prompt,
      aspect_ratio: o.ratio,
      resolution: o.resolution,
      output_format: "png",
      ...(o.refs.length ? { image_input: o.refs.slice(0, 14) } : {}),
    }),
  },
  {
    // Nano Banana 2.1 (Gemini) — un seul id pour texte→image ET image→image
    // (les images vont dans `image_input`, jusqu'à 10). Docs :
    // docs.kie.ai/market/google/nanobanana-2-1. Tarifs kie.ai (page produit,
    // oct. 2026) : 4 / 6 / 9 crédits en 1K / 2K / 4K.
    id: "nano-banana-2-1",
    name: "Nano Banana 2.1",
    desc: "Dernière génération Gemini, 1K à 4K",
    vendor: "Google",
    badge: "NB21",
    tag: "NEW",
    aspectRatios: NB_RATIOS,
    resolutions: ["1K", "2K", "4K"],
    maxRefs: 10,
    cost: (o) => ({ "1K": 4, "2K": 6, "4K": 9 }[o.resolution] ?? 4),
    buildInput: (o) => ({
      prompt: o.prompt,
      aspect_ratio: o.ratio,
      resolution: o.resolution,
      output_format: "png",
      ...(o.refs.length ? { image_input: o.refs.slice(0, 10) } : {}),
    }),
  },
  {
    id: "nano-banana-2-lite",
    name: "Nano Banana 2 Lite",
    desc: "Génération 1K rapide et économique",
    vendor: "Google",
    badge: "NBL",
    tag: "FAST",
    aspectRatios: NB_RATIOS,
    resolutions: ["1K"],
    maxRefs: 10,
    cost: () => 4,
    buildInput: (o) => ({
      prompt: o.prompt,
      aspect_ratio: o.ratio,
      ...(o.refs.length ? { image_urls: o.refs.slice(0, 10) } : {}),
    }),
  },
  {
    // Le modèle Google d'origine (Gemini 2.5 Flash Image) — celui que tout le
    // monde appelle juste « Nano Banana », avant les déclinaisons 2/Pro/Lite.
    // Absent du catalogue jusqu'ici alors qu'il est toujours actif chez
    // kie.ai : c'est l'option la moins chère de toute la famille, pensée pour
    // du gros volume plutôt que la meilleure qualité. Vérifié sur
    // docs.kie.ai/market/google/nano-banana (texte→image) et
    // .../nano-banana-edit (image→image, jusqu'à 10 références) : pas de
    // palier de résolution, seul le ratio pilote la taille de sortie.
    id: "google/nano-banana",
    i2iId: "google/nano-banana-edit",
    name: "Nano Banana",
    desc: "Gemini 2.5 Flash — le plus économique de la famille",
    vendor: "Google",
    badge: "NB",
    aspectRatios: ["auto", "1:1", "9:16", "16:9", "3:4", "4:3", "3:2", "2:3", "5:4", "4:5", "21:9"],
    maxRefs: 10,
    cost: () => 4,
    buildInput: (o) => ({
      prompt: o.prompt,
      aspect_ratio: o.ratio,
      output_format: "png",
      ...(o.refs.length ? { image_urls: o.refs.slice(0, 10) } : {}),
    }),
  },
  // ---- Modèles servis par Grsai (second fournisseur, voir lib/grsai.js) ----
  // Même famille Google que ci-dessus, bien moins cher (tarifs du tableau de
  // bord Grsai du 15/10/2026, convertis en équivalent crédits kie.ai :
  // ¥1 ≈ 0,14 $ et 1 crédit kie.ai = 0,005 $, soit ~28 crédits par ¥).
  // Réservés à l'app web : le MCP, l'API REST et les Workflows n'ont pas de
  // clé Grsai, ils n'exposent donc que les modèles kie.ai (KIE_IMAGE_MODELS).
  {
    id: "grsai/nano-banana-pro",
    provider: "grsai",
    name: "Nano Banana Pro · Grsai",
    desc: "Nano Banana Pro via Grsai — environ 7× moins cher",
    vendor: "Google",
    badge: "NBP",
    aspectRatios: NB_RATIOS,
    resolutions: ["1K", "2K", "4K"],
    maxRefs: 14,
    cost: () => 2.5,
    buildInput: (o) => ({
      prompt: o.prompt,
      aspectRatio: o.ratio,
      ...(o.resolution ? { imageSize: o.resolution } : {}),
      ...(o.refs.length ? { urls: o.refs.slice(0, 14) } : {}),
    }),
  },
  {
    id: "grsai/nano-banana-2",
    provider: "grsai",
    name: "Nano Banana 2 · Grsai",
    desc: "Nano Banana 2 via Grsai — prix unique toutes résolutions",
    vendor: "Google",
    badge: "NB2",
    aspectRatios: NB_RATIOS,
    resolutions: ["1K", "2K", "4K"],
    maxRefs: 14,
    cost: () => 1.7,
    buildInput: (o) => ({
      prompt: o.prompt,
      aspectRatio: o.ratio,
      ...(o.resolution ? { imageSize: o.resolution } : {}),
      ...(o.refs.length ? { urls: o.refs.slice(0, 14) } : {}),
    }),
  },
  {
    id: "grsai/nano-banana-2.1",
    provider: "grsai",
    name: "Nano Banana 2.1 · Grsai",
    desc: "Nano Banana 2.1 via Grsai — prix unique toutes résolutions",
    vendor: "Google",
    badge: "NB21",
    tag: "NEW",
    aspectRatios: NB_RATIOS,
    resolutions: ["1K", "2K", "4K"],
    maxRefs: 14,
    cost: () => 1.7,
    buildInput: (o) => ({
      prompt: o.prompt,
      aspectRatio: o.ratio,
      ...(o.resolution ? { imageSize: o.resolution } : {}),
      ...(o.refs.length ? { urls: o.refs.slice(0, 14) } : {}),
    }),
  },
  {
    id: "grsai/nano-banana-2-lite",
    provider: "grsai",
    name: "Nano Banana 2 Lite · Grsai",
    desc: "Génération 1K très économique via Grsai",
    vendor: "Google",
    badge: "NBL",
    tag: "FAST",
    aspectRatios: NB_RATIOS,
    maxRefs: 10,
    cost: () => 0.6,
    buildInput: (o) => ({
      prompt: o.prompt,
      aspectRatio: o.ratio,
      ...(o.refs.length ? { urls: o.refs.slice(0, 10) } : {}),
    }),
  },
  {
    id: "grsai/nano-banana-fast",
    provider: "grsai",
    name: "Nano Banana · Grsai",
    desc: "Nano Banana d'origine via Grsai — le moins cher",
    vendor: "Google",
    badge: "NB",
    tag: "FAST",
    aspectRatios: NB_RATIOS,
    maxRefs: 10,
    cost: () => 0.6,
    buildInput: (o) => ({
      prompt: o.prompt,
      aspectRatio: o.ratio,
      ...(o.refs.length ? { urls: o.refs.slice(0, 10) } : {}),
    }),
  },
  {
    id: "seedream/5-pro-text-to-image",
    i2iId: "seedream/5-pro-image-to-image",
    name: "Seedream 5.0 Pro",
    desc: "Images cohérentes, raisonnement visuel",
    vendor: "ByteDance",
    badge: "SD5",
    tag: "NEW",
    aspectRatios: SEEDREAM_RATIOS,
    resolutions: ["1K", "2K"],
    maxRefs: 10,
    cost: (o) => (o.resolution === "2K" ? 14 : 7),
    buildInput: (o) => ({
      prompt: o.prompt,
      aspect_ratio: o.ratio,
      quality: o.resolution === "2K" ? "high" : "basic",
      output_format: "png",
      ...(o.refs.length ? { image_urls: o.refs.slice(0, 10) } : {}),
    }),
  },
  {
    // Docs : docs.kie.ai/market/seedream/5-flash-text-to-image et
    // …/5-flash-image-to-image. `size` (1K / 1.5K / 2K) remplace le `quality`
    // de la 5.0 Lite ; 1K et 2K au même prix (3,24 crédits, page produit kie.ai).
    id: "seedream/5-flash-text-to-image",
    i2iId: "seedream/5-flash-image-to-image",
    name: "Seedream 5.0 Flash",
    desc: "Rapide et très économique",
    vendor: "ByteDance",
    badge: "S5F",
    tag: "€",
    aspectRatios: SEEDREAM_RATIOS,
    resolutions: ["1K", "1.5K", "2K"],
    maxRefs: 10,
    cost: () => 3.24,
    buildInput: (o) => ({
      prompt: o.prompt,
      aspect_ratio: o.ratio,
      size: o.resolution,
      output_format: "png",
      ...(o.refs.length ? { image_urls: o.refs.slice(0, 10) } : {}),
    }),
  },
  {
    id: "seedream/5-lite-text-to-image",
    i2iId: "seedream/5-lite-image-to-image",
    name: "Seedream 5.0 Lite",
    desc: "Jusqu'à 4K, bon rapport qualité-prix",
    vendor: "ByteDance",
    badge: "S5L",
    aspectRatios: SEEDREAM_RATIOS,
    resolutions: ["2K", "3K", "4K"],
    maxRefs: 14,
    cost: () => 5.5,
    buildInput: (o) => ({
      prompt: o.prompt,
      aspect_ratio: o.ratio,
      quality: { "2K": "basic", "3K": "high", "4K": "ultra" }[o.resolution] || "basic",
      output_format: "png",
      ...(o.refs.length ? { image_urls: o.refs.slice(0, 14) } : {}),
    }),
  },
  {
    id: "seedream/4.5-text-to-image",
    i2iId: "seedream/4.5-edit",
    name: "Seedream 4.5",
    desc: "Modèle 4K polyvalent de ByteDance",
    vendor: "ByteDance",
    badge: "S45",
    aspectRatios: SEEDREAM_RATIOS,
    resolutions: ["2K", "4K"],
    maxRefs: 14,
    cost: () => 6.5,
    buildInput: (o) => ({
      prompt: o.prompt,
      aspect_ratio: o.ratio,
      quality: o.resolution === "4K" ? "high" : "basic",
      ...(o.refs.length ? { image_urls: o.refs.slice(0, 14) } : {}),
    }),
  },
  {
    id: "flux-2/pro-text-to-image",
    i2iId: "flux-2/pro-image-to-image",
    name: "Flux 2 Pro",
    desc: "Détail optimisé, très bon marché",
    vendor: "Black Forest Labs",
    badge: "FX2",
    aspectRatios: FLUX_RATIOS,
    resolutions: ["1K", "2K"],
    maxRefs: 8,
    cost: (o) => (o.resolution === "2K" ? 7 : 5),
    buildInput: (o) => ({
      prompt: o.prompt,
      aspect_ratio: o.ratio,
      resolution: o.resolution,
      ...(o.refs.length ? { input_urls: o.refs.slice(0, 8) } : {}),
    }),
  },
  {
    id: "flux-2/flex-text-to-image",
    i2iId: "flux-2/flex-image-to-image",
    name: "Flux 2 Flex",
    desc: "Contrôle fin, rendu haut de gamme",
    vendor: "Black Forest Labs",
    badge: "FXF",
    aspectRatios: FLUX_RATIOS,
    resolutions: ["1K", "2K"],
    maxRefs: 8,
    cost: (o) => (o.resolution === "2K" ? 24 : 14),
    buildInput: (o) => ({
      prompt: o.prompt,
      aspect_ratio: o.ratio,
      resolution: o.resolution,
      ...(o.refs.length ? { input_urls: o.refs.slice(0, 8) } : {}),
    }),
  },
  {
    id: "gpt-image/1.5-text-to-image",
    i2iId: "gpt-image/1.5-image-to-image",
    name: "GPT Image 1.5",
    desc: "Génération et édition d'images OpenAI",
    vendor: "OpenAI",
    badge: "G15",
    aspectRatios: ["1:1", "2:3", "3:2"],
    resolutions: ["Medium", "High"],
    maxRefs: 16,
    cost: (o) => (o.resolution === "High" ? 22 : 4),
    buildInput: (o) => ({
      prompt: o.prompt,
      aspect_ratio: o.ratio,
      quality: o.resolution === "High" ? "high" : "medium",
      ...(o.refs.length ? { input_urls: o.refs.slice(0, 16) } : {}),
    }),
  },
  {
    // Schémas Kie.ai vérifiés le 22/09/2026 :
    // `qwen2-1/text-to-image` et `qwen2-1/image-to-image`. Cette génération
    // unifiée accepte jusqu'à 10 images de référence, en 1K ou 2K.
    id: "qwen2-1/text-to-image",
    i2iId: "qwen2-1/image-to-image",
    name: "Qwen Image 2.1",
    desc: "Images 2K, transparence native et édition multi-référence",
    vendor: "Alibaba",
    badge: "Q21",
    tag: "NEW",
    aspectRatios: QWEN_21_RATIOS,
    resolutions: ["1K", "2K"],
    maxRefs: 10,
    cost: (o) => (o.resolution === "2K" ? 8 : 4),
    buildInput: (o) => ({
      prompt: o.prompt,
      aspect_ratio: o.ratio,
      resolution: o.resolution,
      background: "opaque",
      output_format: "png",
      enhance_prompt: true,
      ...(o.refs.length ? { image_urls: o.refs.slice(0, 10) } : {}),
    }),
  },
  {
    id: "qwen3/text-to-image",
    i2iId: "qwen3/image-to-image",
    name: "Qwen Image 3.0",
    desc: "Typographie soignée, mises en page structurées",
    vendor: "Alibaba",
    badge: "QW3",
    aspectRatios: QWEN_RATIOS,
    resolutions: ["1K", "2K"],
    maxRefs: 3,
    cost: () => 4.8,
    buildInput: (o) => ({
      prompt: o.prompt,
      image_size: o.ratio,
      resolution: o.resolution,
      output_format: "png",
      ...(o.refs.length ? { image_urls: o.refs.slice(0, 3) } : {}),
    }),
  },
  {
    id: "qwen3/pro-text-to-image",
    i2iId: "qwen3/pro-image-to-image",
    name: "Qwen Image 3.0 Pro",
    desc: "Version 2K du modèle Qwen",
    vendor: "Alibaba",
    badge: "Q3P",
    aspectRatios: QWEN_RATIOS,
    resolutions: ["1K", "2K"],
    maxRefs: 3,
    cost: (o) => (o.resolution === "2K" ? 12 : 6.4),
    buildInput: (o) => ({
      prompt: o.prompt,
      image_size: o.ratio,
      resolution: o.resolution,
      output_format: "png",
      ...(o.refs.length ? { image_urls: o.refs.slice(0, 3) } : {}),
    }),
  },
  {
    id: "ideogram/v3-text-to-image",
    name: "Ideogram V3",
    desc: "Excellence typographique et affiches",
    vendor: "Ideogram",
    badge: "ID3",
    // Ideogram n'accepte pas de ratio libre : on mappe vers ses presets image_size
    aspectRatios: ["1:1", "4:3", "3:4", "16:9", "9:16"],
    resolutions: ["Turbo", "Balanced", "Quality"],
    maxRefs: 0,
    cost: (o) => ({ Turbo: 3.5, Balanced: 7, Quality: 10 }[o.resolution] ?? 7),
    buildInput: (o) => ({
      prompt: o.prompt,
      image_size: {
        "1:1": "square_hd",
        "4:3": "landscape_4_3",
        "3:4": "portrait_4_3",
        "16:9": "landscape_16_9",
        "9:16": "portrait_16_9",
      }[o.ratio] || "square_hd",
      rendering_speed: o.resolution.toUpperCase(),
      style: "AUTO",
    }),
  },
  {
    id: "google/imagen4",
    name: "Imagen 4",
    desc: "Photoréalisme signé Google",
    vendor: "Google",
    badge: "IM4",
    aspectRatios: ["auto", "1:1", "16:9", "9:16", "3:4", "4:3"],
    resolutions: ["Standard"],
    maxRefs: 0,
    // 8 crédits — vérifié sur kie.ai/pricing (14/09/2026), pas 6 comme
    // estimé précédemment faute de tarif publié à l'époque.
    cost: () => 8,
    buildInput: (o) => ({ prompt: o.prompt, aspect_ratio: o.ratio }),
  },
  {
    id: "google/imagen4-fast",
    name: "Imagen 4 Fast",
    desc: "Imagen le plus rapide et le moins cher",
    vendor: "Google",
    badge: "I4F",
    tag: "FAST",
    aspectRatios: ["auto", "1:1", "16:9", "9:16", "3:4", "4:3"],
    resolutions: ["Standard"],
    maxRefs: 0,
    cost: () => 4,
    buildInput: (o) => ({ prompt: o.prompt, aspect_ratio: o.ratio }),
  },
  {
    id: "google/imagen4-ultra",
    name: "Imagen 4 Ultra",
    desc: "Imagen le plus détaillé",
    vendor: "Google",
    badge: "I4U",
    aspectRatios: ["auto", "1:1", "16:9", "9:16", "3:4", "4:3"],
    resolutions: ["Ultra"],
    maxRefs: 0,
    cost: () => 12,
    buildInput: (o) => ({ prompt: o.prompt, aspect_ratio: o.ratio }),
  },
  {
    id: "wan/2-7-image",
    name: "Wan 2.7 Image",
    desc: "Jusqu'à 4K, palette de couleurs pilotable",
    vendor: "Wan",
    badge: "W27",
    aspectRatios: ["1:1", "16:9", "4:3", "21:9", "3:4", "9:16", "8:1", "1:8"],
    resolutions: ["1K", "2K", "4K"],
    maxRefs: 9,
    cost: () => 4.8,
    buildInput: (o) => ({
      prompt: o.prompt,
      aspect_ratio: o.ratio,
      resolution: o.resolution,
      n: 1,
      ...(o.refs.length ? { input_urls: o.refs.slice(0, 9) } : {}),
    }),
  },
  {
    id: "wan/2-7-image-pro",
    name: "Wan 2.7 Image Pro",
    desc: "Wan 2.7 en qualité supérieure",
    vendor: "Wan",
    badge: "W2P",
    aspectRatios: ["1:1", "16:9", "4:3", "21:9", "3:4", "9:16", "8:1", "1:8"],
    resolutions: ["1K", "2K", "4K"],
    maxRefs: 9,
    cost: () => 12,
    buildInput: (o) => ({
      prompt: o.prompt,
      aspect_ratio: o.ratio,
      resolution: o.resolution,
      n: 1,
      ...(o.refs.length ? { input_urls: o.refs.slice(0, 9) } : {}),
    }),
  },
  {
    // Nouveau modèle image de xAI (endpoint « image-edit », pas
    // « image-to-image » malgré l'URL de la doc) — vérifié sur
    // docs.kie.ai/market/grok-imagine-image-2-0/text-to-image et .../
    // image-edit. Schéma minimal : ni résolution ni mode, juste un ratio et
    // jusqu'à 5 images de référence en édition. « auto » n'est accepté que
    // côté édition (pas en text-to-image) : on garde GROK_RATIOS commun aux
    // deux, sans « auto », plutôt que d'envoyer une valeur refusée par l'une
    // des deux variantes.
    id: "grok-imagine-image-2-0/text-to-image",
    i2iId: "grok-imagine-image-2-0/image-edit",
    name: "Grok Imagine Image 2.0",
    desc: "Nouvelle génération xAI, édition par référence",
    vendor: "xAI",
    badge: "GK2",
    tag: "NEW",
    aspectRatios: GROK_RATIOS,
    maxRefs: 5,
    // 4 crédits, identique en texte→image et en édition (kie.ai/pricing).
    cost: () => 4,
    buildInput: (o) => ({
      prompt: o.prompt,
      aspect_ratio: o.ratio,
      ...(o.refs.length ? { image_urls: o.refs.slice(0, 5) } : {}),
    }),
  },
  {
    id: "grok-imagine/text-to-image",
    i2iId: "grok-imagine/image-to-image",
    name: "Grok Imagine",
    desc: "Styles d'images variés par xAI",
    vendor: "xAI",
    badge: "GRK",
    aspectRatios: GROK_RATIOS,
    resolutions: ["Speed", "Quality"],
    maxRefs: 1,
    // Vérifié sur kie.ai/pricing (14/09/2026) : Speed facture 4 crédits
    // (kie.ai rend 2 images pour ce prix, mais on n'en récupère et affiche
    // qu'une, comme pour tous les autres modèles du catalogue), Quality
    // (enable_pro) coûte 5 — pas un tarif flat à 4 comme avant vérification.
    cost: (o) => (o.resolution === "Quality" ? 5 : 4),
    buildInput: (o) =>
      o.refs.length
        ? { prompt: o.prompt, image_urls: o.refs.slice(0, 1) }
        : {
            prompt: o.prompt,
            aspect_ratio: o.ratio,
            enable_pro: o.resolution === "Quality",
          },
  },
  {
    id: "z-image",
    name: "Z-Image",
    desc: "Portraits réalistes, le moins cher",
    vendor: "Alibaba",
    logo: { letter: "Z", color: "#0EA5E9" },
    badge: "ZIM",
    tag: "€",
    aspectRatios: ["1:1", "4:3", "3:4", "16:9", "9:16"],
    resolutions: ["Standard"],
    maxRefs: 0,
    cost: () => 0.8,
    buildInput: (o) => ({ prompt: o.prompt, aspect_ratio: o.ratio }),
  },
];

/* ==========================================================================
   VIDÉOS
   ========================================================================== */

export const VIDEO_MODELS = [
  {
    // Annoncé par Google DeepMind à I/O 2026, sorti en tant que modèle
    // « any-to-any » (texte/image/audio/vidéo → vidéo). L'API kie.ai
    // (docs.kie.ai/market/gemini-omni-video) expose aussi video_list,
    // audio_ids et character_ids — des références générées par TROIS
    // autres endpoints (gemini-omni-audio, gemini-omni-character) qu'il
    // faudrait appeler à part pour les alimenter. Non câblé ici : rien
    // dans l'appli ne gère encore ce genre de référence à plusieurs étapes.
    // On expose le cœur (texte + jusqu'à 7 images de référence), comme les
    // autres modèles du catalogue.
    id: "gemini-omni-video",
    name: "Gemini Omni",
    desc: "Vidéo multimodale, montage par instructions",
    vendor: "Google",
    badge: "OMNI",
    tag: "NEW",
    aspectRatios: ["16:9", "9:16"],
    durations: ["4", "6", "8", "10"],
    resolutions: ["720p", "1080p"],
    audio: false,
    maxRefs: 7,
    // Pas flat comme cru précédemment (126 ne valait que pour 10 s) : la
    // grille kie.ai (vérifiée le 14/09/2026) donne, sans vidéo source et
    // jusqu'à 1080p, 63/84/105/126 crédits pour 4/6/8/10 s — une droite
    // exacte de 21 + 10,5 crédits/s. Le 4K suit une autre droite
    // (105 + 10,5×durée) mais n'est pas exposé ici (pas dans `resolutions`
    // ci-dessus), donc pas câblé.
    cost: (o) => 21 + 10.5 * Number(o.duration || 4),
    buildInput: (o) => ({
      prompt: o.prompt,
      duration: String(o.duration),
      aspect_ratio: o.ratio,
      resolution: o.resolution,
      ...(o.refs.length ? { image_urls: o.refs.slice(0, 7) } : {}),
    }),
  },
  {
    // Gemini Omni 1.1 Flash (docs.kie.ai/market/google/gemini-omni-flash-1-1) :
    // même forme que Gemini Omni, durées 4/6/8/10 s. Grille relevée sur
    // kie.ai/gemini-omni-flash-1-1 (17/10/2026) : sans vidéo source, 63/84/105/
    // 126 crédits pour 4/6/8/10 s de 360p à 1080p (= 21 + 10,5 × durée), et
    // 147/168/189/210 en 4k (= 105 + 10,5 × durée). Le 360p n'est pas exposé.
    id: "google/gemini-omni-flash-1-1",
    name: "Gemini Omni 1.1 Flash",
    desc: "Gemini Omni 1.1, texte et images vers vidéo",
    vendor: "Google",
    badge: "OM11",
    tag: "NEW",
    aspectRatios: ["16:9", "9:16"],
    durations: ["4", "6", "8", "10"],
    resolutions: ["720p", "1080p", "4k"],
    audio: false,
    maxRefs: 7,
    cost: (o) => (o.resolution === "4k" ? 105 : 21) + 10.5 * Number(o.duration || 4),
    buildInput: (o) => ({
      prompt: o.prompt,
      duration: String(o.duration),
      aspect_ratio: o.ratio,
      resolution: o.resolution,
      ...(o.refs.length ? { image_urls: o.refs.slice(0, 7) } : {}),
    }),
  },
  {
    id: "kling-3.0/video",
    name: "Kling 3.0",
    desc: "Vidéos cinématiques avec audio",
    vendor: "Kling AI",
    badge: "KL3",
    aspectRatios: ["16:9", "9:16", "1:1"],
    durations: secs(3, 15),
    modes: ["std", "pro", "4K"],
    audio: true,
    maxRefs: 1,
    cost: (o) => {
      const map = o.audio
        ? { std: 20, pro: 27, "4K": 67 }
        : { std: 14, pro: 18, "4K": 67 };
      return (map[o.mode] ?? 18) * Number(o.duration || 5);
    },
    buildInput: (o) => ({
      prompt: o.prompt,
      sound: o.audio,
      duration: String(o.duration),
      aspect_ratio: o.ratio,
      mode: o.mode,
      // `multi_shots` est OBLIGATOIRE dans le schéma Kling 3.0, même pour une
      // vidéo à un seul plan. Absent, l'API refuse tout net avec
      // « multi_shots cannot be empty » — le modèle était donc inutilisable.
      // À false, c'est `prompt` qui s'applique ; à true, il faudrait fournir
      // `multi_prompt` (jusqu'à 5 plans, 15 s cumulées), ce que l'interface
      // n'expose pas encore.
      multi_shots: false,
      ...(o.refs.length ? { image_urls: o.refs.slice(0, 1) } : {}),
    }),
  },
  {
    // Kling 3.0 Omni (docs.kie.ai/market/kling/v3-omni-text-to-video et
    // …/v3-omni-image-to-video) : pas de `mode` std/pro, la qualité se règle
    // par la résolution (720p / 1080p / 4k). En image→vidéo le format suit
    // l'image (`aspect_ratio` omis). Multi-plans (multi_prompt) et éléments
    // non exposés. Tarifs kie.ai (page kie.ai/kling-o3) : sans audio 14 / 18
    // / 67 crédits/s, avec audio 18 / 23 / 67.
    id: "kling-3.0-omni/text-to-video",
    i2vId: "kling-3.0-omni/image-to-video",
    name: "Kling 3.0 Omni",
    desc: "Kling 3.0 Omni, jusqu'à 4K avec audio",
    vendor: "Kling AI",
    badge: "KLO",
    tag: "NEW",
    aspectRatios: ["16:9", "9:16", "1:1"],
    durations: secs(3, 15),
    resolutions: ["720p", "1080p", "4k"],
    audio: true,
    maxRefs: 1,
    cost: (o) => {
      const map = o.audio
        ? { "720p": 18, "1080p": 23, "4k": 67 }
        : { "720p": 14, "1080p": 18, "4k": 67 };
      return (map[o.resolution] ?? 18) * Number(o.duration || 5);
    },
    buildInput: (o) => ({
      prompt: o.prompt,
      duration: Number(o.duration),
      resolution: o.resolution,
      audio: o.audio,
      ...(o.refs.length ? { image_urls: o.refs.slice(0, 1), aspect_ratio: "auto" } : { aspect_ratio: o.ratio }),
    }),
  },
  {
    id: "kling/v3-turbo-text-to-video",
    i2vId: "kling/v3-turbo-image-to-video",
    name: "Kling 3.0 Turbo",
    desc: "Kling 3.0 plus rapide, sans audio",
    vendor: "Kling AI",
    badge: "K3T",
    tag: "FAST",
    aspectRatios: ["16:9", "9:16", "1:1"],
    durations: secs(3, 15),
    resolutions: ["720p", "1080p"],
    audio: false,
    maxRefs: 1,
    cost: perSec({ "720p": 18, "1080p": 22.5 }),
    buildInput: (o) => ({
      prompt: o.prompt,
      duration: String(o.duration),
      resolution: o.resolution,
      ...(o.refs.length ? { image_urls: o.refs.slice(0, 1) } : { aspect_ratio: o.ratio }),
    }),
  },
  {
    id: "kling-2.6/text-to-video",
    i2vId: "kling-2.6/image-to-video",
    name: "Kling 2.6",
    desc: "Vidéos 5 ou 10 s avec son",
    vendor: "Kling AI",
    badge: "K26",
    aspectRatios: ["16:9", "9:16", "1:1"],
    durations: ["5", "10"],
    audio: true,
    maxRefs: 1,
    cost: (o) => {
      const base = Number(o.duration) === 10 ? 110 : 55;
      return o.audio ? base * 2 : base;
    },
    buildInput: (o) => ({
      prompt: o.prompt,
      sound: o.audio,
      duration: String(o.duration),
      ...(o.refs.length ? { image_urls: o.refs.slice(0, 1) } : { aspect_ratio: o.ratio }),
    }),
  },
  {
    // Seedance 2.5 : un seul id pour texte→vidéo, image→vidéo et références
    // multimodales (docs.kie.ai/market/bytedance/seedance-2-5), jusqu'à 30 s
    // en 1080p. Tarifs « sans vidéo source » (page kie.ai/seedance-2-5, oct.
    // 2026) : 28 / 63 / 158 crédits par seconde. Avec une vidéo de référence,
    // kie.ai facture moins cher mais compte aussi sa durée — non géré ici.
    // Le mode `draft` (2 étapes, 480p puis rendu final via
    // seedance-2-5-draft) n'est pas exposé.
    id: "bytedance/seedance-2-5",
    name: "Seedance 2.5",
    desc: "Seedance dernière génération, jusqu'à 30 s en 1080p",
    vendor: "ByteDance",
    badge: "SD25",
    tag: "NEW",
    aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9", "adaptive"],
    durations: secs(4, 30),
    resolutions: ["480p", "720p", "1080p"],
    audio: true,
    maxRefs: 1,
    multimodalRefs: true,
    cost: perSec({ "480p": 28, "720p": 63, "1080p": 158 }),
    buildInput: (o) => ({
      prompt: o.prompt,
      generate_audio: o.audio,
      resolution: o.resolution,
      aspect_ratio: o.ratio,
      duration: Number(o.duration),
      ...(o.refs.length ? { first_frame_url: o.refs[0] } : {}),
      ...multiRefs(o.multi),
    }),
  },
  {
    id: "bytedance/seedance-2",
    name: "Seedance 2.0",
    desc: "Vidéo multimodale jusqu'en 4K",
    vendor: "ByteDance",
    badge: "SD2",
    tag: "NEW",
    aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9", "adaptive"],
    durations: secs(4, 15),
    resolutions: ["480p", "720p", "1080p", "4K"],
    audio: true,
    maxRefs: 1,
    multimodalRefs: true,
    cost: perSec({ "480p": 19, "720p": 41, "1080p": 102, "4K": 208 }),
    buildInput: (o) => ({
      prompt: o.prompt,
      generate_audio: o.audio,
      // L'enum de l'API est en minuscules (480p, 720p, 1080p, 4k) : on
      // affiche « 4K » dans l'interface, mais on envoie « 4k », sans quoi la
      // requête est rejetée. Vérifié sur docs.kie.ai/market/bytedance/seedance-2.
      resolution: String(o.resolution || "").toLowerCase(),
      aspect_ratio: o.ratio,
      duration: Number(o.duration),
      ...(o.refs.length ? { first_frame_url: o.refs[0] } : {}),
      // Références multimodales (images / vidéos / voix) — incompatibles avec first_frame_url (contrôlé dans startVideo).
      ...multiRefs(o.multi),
    }),
  },
  {
    id: "bytedance/seedance-2-fast",
    name: "Seedance 2.0 Fast",
    desc: "Seedance 2.0 accéléré",
    vendor: "ByteDance",
    badge: "SDF",
    tag: "FAST",
    aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9", "adaptive"],
    durations: secs(4, 15),
    resolutions: ["480p", "720p"],
    audio: true,
    maxRefs: 1,
    multimodalRefs: true,
    // 11,7 (480p) / 24,8 (720p) — vérifié sur kie.ai/pricing (14/09/2026),
    // tarif « sans vidéo source » (celui qui s'applique ici : les
    // références de ce catalogue sont des images de départ, pas des
    // vidéos). Remplace 15,5/33, jamais confirmés contre la grille réelle.
    cost: perSec({ "480p": 11.7, "720p": 24.8 }),
    buildInput: (o) => ({
      prompt: o.prompt,
      generate_audio: o.audio,
      resolution: o.resolution,
      aspect_ratio: o.ratio,
      duration: Number(o.duration),
      ...(o.refs.length ? { first_frame_url: o.refs[0] } : {}),
      // Références multimodales (images / vidéos / voix) — incompatibles avec first_frame_url (contrôlé dans startVideo).
      ...multiRefs(o.multi),
    }),
  },
  {
    id: "bytedance/seedance-2-mini",
    name: "Seedance 2.0 Mini",
    desc: "Seedance le plus économique",
    vendor: "ByteDance",
    badge: "SDM",
    tag: "€",
    aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9", "adaptive"],
    durations: secs(4, 15),
    resolutions: ["480p", "720p"],
    audio: true,
    maxRefs: 1,
    multimodalRefs: true,
    // 3,8 (480p) / 8,2 (720p) — vérifié sur kie.ai/pricing (14/09/2026),
    // tarif « sans vidéo source ». Remplace 9,5/20,5, jamais confirmés.
    cost: perSec({ "480p": 3.8, "720p": 8.2 }),
    buildInput: (o) => ({
      prompt: o.prompt,
      generate_audio: o.audio,
      resolution: o.resolution,
      aspect_ratio: o.ratio,
      duration: Number(o.duration),
      ...(o.refs.length ? { first_frame_url: o.refs[0] } : {}),
      // Références multimodales (images / vidéos / voix) — incompatibles avec first_frame_url (contrôlé dans startVideo).
      ...multiRefs(o.multi),
    }),
  },
  {
    id: "bytedance/seedance-1.5-pro",
    name: "Seedance 1.5 Pro",
    desc: "Excellent rapport qualité-prix",
    vendor: "ByteDance",
    badge: "S15",
    tag: "€",
    aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
    durations: secs(4, 12),
    resolutions: ["480p", "720p", "1080p"],
    audio: true,
    maxRefs: 2,
    cost: (o) => {
      const map = o.audio
        ? { "480p": 3.5, "720p": 7, "1080p": 15 }
        : { "480p": 1.75, "720p": 3.5, "1080p": 7.5 };
      return (map[o.resolution] ?? 3.5) * Number(o.duration || 5);
    },
    buildInput: (o) => ({
      prompt: o.prompt,
      generate_audio: o.audio,
      resolution: o.resolution,
      aspect_ratio: o.ratio,
      duration: Number(o.duration),
      ...(o.refs.length ? { input_urls: o.refs.slice(0, 2) } : {}),
    }),
  },
  {
    id: "minimax-h3/text-to-video",
    i2vId: "minimax-h3/image-to-video",
    name: "MiniMax H3",
    desc: "Vidéo 2K, référence multimodale",
    vendor: "Hailuo",
    badge: "MH3",
    tag: "NEW",
    aspectRatios: ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"],
    durations: secs(4, 15),
    resolutions: ["768P", "2K"],
    audio: false,
    maxRefs: 1,
    // 8 (768p) / 13 (2K) — vérifié sur kie.ai/pricing (14/09/2026). Remplace
    // 22,5/36,5, une estimation environ 3× trop élevée jamais confirmée.
    cost: perSec({ "768P": 8, "2K": 13 }),
    buildInput: (o) => ({
      prompt: o.prompt,
      duration: Number(o.duration),
      resolution: o.resolution,
      ...(o.refs.length ? { first_frame_url: o.refs[0] } : { aspect_ratio: o.ratio }),
    }),
  },
  {
    // Wan 3.0 : un seul id pour texte→vidéo, image→vidéo (first_frame_url) et
    // références (docs.kie.ai/market/wan/3-0-video) — jusqu'à 30 s. Les
    // résolutions de l'API sont en MAJUSCULES (480P/720P/1080P). Tarifs
    // relevés sur kie.ai/wan3.0-video (17/10/2026) : 8 / 16 / 32 crédits/s.
    id: "wan/3-0-video",
    name: "Wan 3.0",
    desc: "Vidéo jusqu'à 30 s, audio et références",
    vendor: "Wan",
    badge: "W30",
    tag: "NEW",
    aspectRatios: ["adaptive", "16:9", "4:3", "1:1", "3:4", "9:16"],
    durations: secs(2, 30),
    resolutions: ["480P", "720P", "1080P"],
    audio: true,
    maxRefs: 1,
    multimodalRefs: true,
    cost: perSec({ "480P": 8, "720P": 16, "1080P": 32 }),
    buildInput: (o) => ({
      prompt: o.prompt,
      resolution: o.resolution,
      duration: Number(o.duration),
      audio: o.audio,
      ...(o.refs.length ? { first_frame_url: o.refs[0] } : { aspect_ratio: o.ratio }),
      ...multiRefs(o.multi),
    }),
  },
  {
    // Variante « haute vitesse » de Wan 3.0 (même schéma, docs.kie.ai/market/
    // wan/3-0-video-prime). Tarifs kie.ai : 12,2 / 25,2 / 50,4 crédits/s.
    id: "wan/3-0-video-prime",
    name: "Wan 3.0 Prime",
    desc: "Wan 3.0 haute vitesse",
    vendor: "Wan",
    badge: "W3P",
    tag: "NEW",
    aspectRatios: ["adaptive", "16:9", "4:3", "1:1", "3:4", "9:16"],
    durations: secs(2, 30),
    resolutions: ["480P", "720P", "1080P"],
    audio: true,
    maxRefs: 1,
    multimodalRefs: true,
    cost: perSec({ "480P": 12.2, "720P": 25.2, "1080P": 50.4 }),
    buildInput: (o) => ({
      prompt: o.prompt,
      resolution: o.resolution,
      duration: Number(o.duration),
      audio: o.audio,
      ...(o.refs.length ? { first_frame_url: o.refs[0] } : { aspect_ratio: o.ratio }),
      ...multiRefs(o.multi),
    }),
  },
  {
    id: "wan/2-7-text-to-video",
    i2vId: "wan/2-7-image-to-video",
    name: "Wan 2.7",
    desc: "Première et dernière image contrôlées",
    vendor: "Wan",
    badge: "W27",
    aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4"],
    durations: secs(2, 15),
    resolutions: ["720p", "1080p"],
    audio: false,
    maxRefs: 1,
    cost: perSec({ "720p": 16, "1080p": 24 }),
    buildInput: (o) => ({
      prompt: o.prompt,
      duration: Number(o.duration),
      resolution: o.resolution,
      ...(o.refs.length ? { first_frame_url: o.refs[0] } : { // Le schéma Wan 2.7 nomme ce champ `ratio`, pas `aspect_ratio`. L'API
      // n'interdit pas les champs inconnus : `aspect_ratio` était donc accepté
      // puis IGNORÉ, et toutes les vidéos sortaient en 16:9 quel que soit le
      // format choisi. Aucune erreur, juste un réglage sans effet.
      ratio: o.ratio }),
    }),
  },
  {
    id: "wan/2-6-text-to-video",
    i2vId: "wan/2-6-image-to-video",
    name: "Wan 2.6",
    desc: "Vidéos 5 à 15 s, multi-plans",
    vendor: "Wan",
    badge: "W26",
    // Wan 2.6 n'expose pas aspect_ratio : le format suit l'image source
    // Pas de format : le schéma Wan 2.6 n'expose aucun champ de ratio, ni en
    // texte→vidéo ni en image→vidéo. L'interface masque donc la pastille.
    durations: ["5", "10", "15"],
    resolutions: ["720p", "1080p"],
    audio: false,
    maxRefs: 1,
    cost: (o) => {
      const d = Number(o.duration) || 5;
      const t = { 5: 0, 10: 1, 15: 2 }[d] ?? 0;
      return (o.resolution === "1080p" ? [104.5, 209.5, 315] : [70, 140, 210])[t];
    },
    buildInput: (o) => ({
      prompt: o.prompt,
      duration: String(o.duration),
      resolution: o.resolution,
      ...(o.refs.length ? { image_urls: o.refs.slice(0, 1) } : {}),
    }),
  },
  {
    id: "grok-imagine/text-to-video",
    i2vId: "grok-imagine/image-to-video",
    name: "Grok Imagine Video",
    desc: "Jusqu'à 30 s, très économique",
    vendor: "xAI",
    badge: "GRV",
    aspectRatios: GROK_RATIOS,
    durations: secs(6, 30),
    resolutions: ["480p", "720p", "1080p"],
    audio: false,
    maxRefs: 7,
    cost: perSec({ "480p": 2.4, "720p": 4.5, "1080p": 8 }),
    buildInput: (o) => ({
      prompt: o.prompt,
      duration: String(o.duration),
      resolution: o.resolution,
      aspect_ratio: o.ratio,
      mode: "normal",
      // L'API n'accepte qu'UNE image en 1080p, sept en dessous. Envoyer les
      // sept en 1080p faisait rejeter la requête. Grok Imagine 1.5 applique
      // déjà cette règle ; celui-ci l'ignorait.
      ...(o.refs.length
        ? { image_urls: o.refs.slice(0, o.resolution === "1080p" ? 1 : 7) }
        : {}),
    }),
  },
  {
    id: "grok-imagine-video-1-5-preview",
    name: "Grok Imagine 1.5",
    desc: "Version préversion, jusqu'à 7 références",
    vendor: "xAI",
    badge: "G15",
    tag: "NEW",
    aspectRatios: ["auto", "1:1", "16:9", "9:16", "3:2", "2:3"],
    durations: secs(1, 15),
    resolutions: ["480p", "720p", "1080p"],
    audio: false,
    maxRefs: 7,
    // 1080p non publié au tarif preview — estimation, recalibrée après usage
    cost: perSec({ "480p": 2.4, "720p": 4.5, "1080p": 9 }),
    buildInput: (o) => ({
      prompt: o.prompt,
      duration: Number(o.duration),
      resolution: o.resolution,
      aspect_ratio: o.ratio,
      // 1080p n'accepte qu'une seule image de référence
      ...(o.refs.length
        ? { image_urls: o.refs.slice(0, o.resolution === "1080p" ? 1 : 7) }
        : {}),
    }),
  },
  {
    id: "happyhorse-1-1/text-to-video",
    i2vId: "happyhorse-1-1/image-to-video",
    name: "HappyHorse 1.1",
    desc: "Modèle vidéo n°1 d'Alibaba",
    vendor: "Alibaba",
    logo: { letter: "H", color: "#D97706" },
    badge: "HH1",
    aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4", "4:5", "5:4", "9:21", "21:9"],
    durations: secs(3, 15),
    resolutions: ["720p", "1080p"],
    audio: false,
    maxRefs: 1,
    cost: perSec({ "720p": 22.5, "1080p": 29 }),
    buildInput: (o) => ({
      prompt: o.prompt,
      duration: Number(o.duration),
      resolution: o.resolution,
      ...(o.refs.length ? { image_urls: o.refs.slice(0, 1) } : { aspect_ratio: o.ratio }),
    }),
  },
  {
    id: "pixverse-v6/text-to-video",
    i2vId: "pixverse-v6/image-to-video",
    name: "PixVerse V6",
    desc: "Vidéo cinématique avec audio natif",
    vendor: "PixVerse",
    badge: "PV6",
    aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4", "2:3", "3:2", "21:9"],
    durations: secs(1, 15),
    resolutions: ["360p", "540p", "720p", "1080p"],
    audio: true,
    maxRefs: 2,
    // Vérifié sur kie.ai/pricing (14/09/2026) : le tarif dépend AUSSI du son
    // (contrairement à l'estimation flat précédente, jamais confirmée) —
    // comme Kling, avec son coûte plus cher que muet.
    cost: (o) => {
      const map = o.audio
        ? { "360p": 5.6, "540p": 7.2, "720p": 9.6, "1080p": 18.4 }
        : { "360p": 4, "540p": 5.6, "720p": 7.2, "1080p": 14.4 };
      return (map[o.resolution] ?? 7.2) * Number(o.duration || 5);
    },
    buildInput: (o) => ({
      prompt: o.prompt,
      duration: Number(o.duration),
      quality: o.resolution,
      generate_audio_switch: o.audio,
      ...(o.refs.length ? { image_urls: o.refs.slice(0, 2) } : { aspect_ratio: o.ratio }),
    }),
  },
];

/* ==========================================================================
   VOIX (Text-to-Speech)
   ========================================================================== */

// Voix ElevenLabs — la liste COMPLÈTE des 67 voix documentées sur
// docs.kie.ai/market/elevenlabs/text-to-speech-multilingual-v2 (« Available
// voices »), pas un sous-ensemble choisi à la main. Deux voix y portent le
// même nom (Mark, Viraj, Hope, Jessica Anne Bogart) avec des ID et
// descriptions différentes — gardées telles quelles, l'ID reste la clé
// unique.
const ELEVEN_VOICES = [
  { id: "EkK5I93UQWFDigLMpZcX", name: "James — rauque, engageant et affirmé" },
  { id: "Z3R5wn05IrDiVCyEkUrK", name: "Arabella — mystérieuse et expressive" },
  { id: "NNl6r8mD7vthiJatiJt1", name: "Bradford — expressif et articulé" },
  { id: "YOq2y2Up4RgXP2HyXjE5", name: "Xavier — annonceur dominant, métallique" },
  { id: "B8gJV1IhpuegLxdpXFOE", name: "Kuon — enjoué, clair et posé" },
  { id: "2zRM7PkgwBPiau2jvVXc", name: "Monika Sogam — grave et naturelle" },
  { id: "1SM7GgM6IMuvQlz2BwM3", name: "Mark — décontracté et léger" },
  { id: "5l5f8iK3YPeGga21rQIX", name: "Adeline — féminine, conversationnelle" },
  { id: "scOwDtmlUjD3prqpp97I", name: "Sam — agent support" },
  { id: "NOpBlnGInO9m6vDvFkFC", name: "Spuds Oxley — sage et accessible" },
  { id: "BZgkqPqms7Kj9ulSkVzn", name: "Eve — authentique, énergique et joyeuse" },
  { id: "wo6udizrrtpIxWGp2qJk", name: "Northern Terry — accent du nord" },
  { id: "gU0LNdkMOQCOrPrwtbee", name: "British Football Announcer — commentateur foot" },
  { id: "DGzg6RaUqxGRTHSBjfgF", name: "Brock — sergent autoritaire et fort" },
  { id: "x70vRnQBMBu4FAYhjJbO", name: "Nathan — animateur radio virtuel" },
  { id: "Sm1seazb4gs7RSlUVw7c", name: "Anika — animée, amicale, engageante" },
  { id: "P1bg08DkjqiVEzOn76yG", name: "Viraj — riche et douce" },
  { id: "qDuRKMlYmrm8trt5QyBn", name: "Taksh — calme, sérieux et fluide" },
  { id: "qXpMhyvQqiRxWQs4qSSB", name: "Horatius — voix de personnage énergique" },
  { id: "TX3LPaxmHKxFdv7VOQHJ", name: "Liam — énergique, créateur de contenu" },
  { id: "N2lVS1w4EtoT3dr4eOWO", name: "Callum — filou à la voix rauque" },
  { id: "FGY2WhTYpPnrIDTdsKH5", name: "Laura — enthousiaste, attitude décalée" },
  { id: "kPzsL2i3teMYv0FxEYQ6", name: "Brittney — réseaux sociaux, fun et jeune" },
  { id: "UgBBYS2sOqTuMpoF3BR0", name: "Mark — conversations naturelles" },
  { id: "hpp4J3VqNfWAUOO0d1Us", name: "Bella — pro, lumineuse et chaleureuse" },
  { id: "nPczCjzI2devNBz1zQrb", name: "Brian — grave, résonnant et apaisant" },
  { id: "uYXf8XasLslADfZ2MB4u", name: "Hope — pétillante et bavarde" },
  { id: "gs0tAILXbY5DNrJrsM6F", name: "Jeff — classe, résonnant et fort" },
  { id: "DTKMou8ccj1ZaWGBiotd", name: "Jamahal — jeune, vibrant et naturel" },
  { id: "vBKc2FfBKJfcZNyEt1n6", name: "Finn — jeune, enthousiaste et énergique" },
  { id: "DYkrAHD8iwork3YSUBbs", name: "Tom — conversations et livres audio" },
  { id: "56AoDkrOh6qfVPDXZ7Pt", name: "Cassidy — nette, directe et claire" },
  { id: "eR40ATw9ArzDf9h3v7t7", name: "Addison 2.0 — accent australien, podcast" },
  { id: "g6xIsTj2HwM6VR4iXFCw", name: "Jessica Anne Bogart — bavarde et amicale" },
  { id: "lcMyyd2HUfFzxdCaC4Ta", name: "Lucy — fraîche et décontractée" },
  { id: "6aDn1KB0hjpdcocrUkmq", name: "Tiffany — naturelle et accueillante" },
  { id: "Sq93GQT4X1lKDXsQcixO", name: "Felix — chaleureux, accent britannique moderne" },
  { id: "flHkNRp1BlvT73UL6gyz", name: "Jessica Anne Bogart — méchante éloquente" },
  { id: "9yzdeviXkFddZ4Oz8Mok", name: "Lutz — rieur et enjoué" },
  { id: "pPdl9cQBQq4p6mRkZy2Z", name: "Emma — adorable et pétillante" },
  { id: "zYcjlYFOd3taleS0gkk3", name: "Edward — fort, sûr de lui, arrogant" },
  { id: "nzeAacJi50IvxcyDnMXa", name: "Marshal — professeur amical et drôle" },
  { id: "ruirxsoakN0GWmGNIo04", name: "John Morgan — cowboy rugueux et robuste" },
  { id: "TC0Zp7WVFzhA8zpTlRqV", name: "Aria — méchante envoûtante" },
  { id: "ljo9gAlSqKOvF6D8sOsX", name: "Viking Bjorn — pillard médiéval épique" },
  { id: "PPzYpIqttlTYA83688JI", name: "Pirate Marshal — voix de pirate" },
  { id: "8JVbfL6oEdmuxKn5DK2C", name: "Johnny Kid — narrateur sérieux et calme" },
  { id: "iCrDUkL56s3C8sCRl7wb", name: "Hope — poétique, romantique, captivante" },
  { id: "wJqPPQ618aTW29mptyoc", name: "Ana Rita — douce, expressive et lumineuse" },
  { id: "EiNlNiXeDU1pqqOPrYMO", name: "John Doe — grave" },
  { id: "4YYIPFl9wE5c4L2eu2Gb", name: "Burt Reynolds — grave, douce et claire" },
  { id: "6F5Zhi321D3Oq7v1oNT4", name: "Hank — narrateur grave et engageant" },
  { id: "YXpFCvM1S3JbWEJhoskW", name: "Wyatt — cowboy rustique et sage" },
  { id: "LG95yZDEHg6fCZdQjLqj", name: "Phil — annonceur explosif et passionné" },
  { id: "CeNX9CMwmxDxUF5Q2Inm", name: "Johnny Dynamite — DJ radio vintage" },
  { id: "aD6riP1btT197c6dACmy", name: "Rachel M — présentatrice radio britannique" },
  { id: "mtrellq69YZsNwzUSyXh", name: "Rex Thunder — grave et costaud" },
  { id: "dHd5gvgSOzSfduK4CvEg", name: "Ed — annonceur de fin de soirée" },
  { id: "eVItLK1UvXctxuaRV2Oq", name: "Jean — femme fatale séduisante et joueuse" },
  { id: "esy0r39YPLQjOczyOib8", name: "Britney — méchante calme et calculatrice" },
  { id: "Tsns2HvNFKfGiNjllgqo", name: "Sven — émotif et gentil" },
  { id: "1U02n4nD6AdIZ9CjF053", name: "Viraj — douce et posée" },
  { id: "AeRdCCKzvd23BpJoofzx", name: "Nathaniel — engageant, britannique et calme" },
  { id: "LruHrtVF6PSyGItzMNHS", name: "Benjamin — grave, chaleureux, apaisant" },
  { id: "1wGbFxmAM3Fgw63G1zZJ", name: "Allison — calme, apaisante, méditative" },
  { id: "hqfrgApggtO1785R4Fsn", name: "Theodore HQ — serein et posé" },
  { id: "MJ0RnG71ty4LH3dvNfSd", name: "Leon — apaisant et posé" },
];

// Voix « prebuilt » Gemini — les 30 voix officielles listées sur
// ai.google.dev/gemini-api/docs/speech-generation (tableau « Voice
// options »), avec leur descripteur de timbre officiel traduit. Mêmes voix
// pour les deux modèles TTS Google.
const GEMINI_VOICES = [
  { id: "Zephyr", name: "Zephyr — lumineuse" },
  { id: "Puck", name: "Puck — enjouée" },
  { id: "Charon", name: "Charon — informative" },
  { id: "Kore", name: "Kore — ferme" },
  { id: "Fenrir", name: "Fenrir — exaltée" },
  { id: "Leda", name: "Leda — juvénile" },
  { id: "Orus", name: "Orus — ferme" },
  { id: "Aoede", name: "Aoede — légère" },
  { id: "Callirrhoe", name: "Callirrhoe — décontractée" },
  { id: "Autonoe", name: "Autonoe — lumineuse" },
  { id: "Enceladus", name: "Enceladus — soufflée" },
  { id: "Iapetus", name: "Iapetus — claire" },
  { id: "Umbriel", name: "Umbriel — décontractée" },
  { id: "Algieba", name: "Algieba — douce" },
  { id: "Despina", name: "Despina — douce" },
  { id: "Erinome", name: "Erinome — claire" },
  { id: "Algenib", name: "Algenib — granuleuse" },
  { id: "Rasalgethi", name: "Rasalgethi — informative" },
  { id: "Laomedeia", name: "Laomedeia — enjouée" },
  { id: "Achernar", name: "Achernar — douce" },
  { id: "Alnilam", name: "Alnilam — ferme" },
  { id: "Schedar", name: "Schedar — régulière" },
  { id: "Gacrux", name: "Gacrux — mature" },
  { id: "Pulcherrima", name: "Pulcherrima — affirmée" },
  { id: "Achird", name: "Achird — amicale" },
  { id: "Zubenelgenubi", name: "Zubenelgenubi — décontractée" },
  { id: "Vindemiatrix", name: "Vindemiatrix — douce" },
  { id: "Sadachbia", name: "Sadachbia — vive" },
  { id: "Sadaltager", name: "Sadaltager — savante" },
  { id: "Sulafat", name: "Sulafat — chaleureuse" },
];

// Langues acceptées par `language_code` — sous-ensemble des ~70 langues
// listées côté kie.ai (multilingual-v2 comme V3 les reconnaissent, mais
// SEUL turbo-2-5 et V3 acceptent réellement ce champ ; multilingual-v2 le
// refuse en erreur, voir plus bas). Vide = détection automatique.
export const SPEECH_LANGUAGES = [
  { code: "", name: "Auto" },
  { code: "fr", name: "Français" },
  { code: "en", name: "Anglais" },
  { code: "es", name: "Espagnol" },
  { code: "de", name: "Allemand" },
  { code: "it", name: "Italien" },
  { code: "pt", name: "Portugais" },
  { code: "nl", name: "Néerlandais" },
  { code: "pl", name: "Polonais" },
  { code: "ja", name: "Japonais" },
  { code: "ko", name: "Coréen" },
  { code: "zh", name: "Chinois" },
  { code: "ar", name: "Arabe" },
  { code: "hi", name: "Hindi" },
];

// multilingual-v2 : pas de `language_code` dans le payload — docs.kie.ai le
// dit explicitement (« only Turbo v2.5 ... support language enforcement.
// For other models, an error will be returned if language code is
// provided »). Les 4 réglages fins (stability/similarity_boost/style/speed)
// restent en revanche communs aux deux modèles « classiques ».
const elevenSpeechInput = (o) => ({
  text: o.prompt,
  voice: o.voice || ELEVEN_VOICES[0].id,
  stability: o.stability ?? 0.5,
  similarity_boost: o.similarityBoost ?? 0.75,
  style: o.style ?? 0,
  speed: o.speed ?? 1,
});

// turbo-2-5 : même schéma, avec `language_code` en plus (seul modèle
// « classique » à l'accepter).
const elevenSpeechInputWithLanguage = (o) => ({
  ...elevenSpeechInput(o),
  ...(o.languageCode ? { language_code: o.languageCode } : {}),
});

// Gemini expose un format multi-locuteurs (speakers[] + dialogue_turns[]) —
// on n'en câble qu'un seul ici (l'interface ne construit pas encore un
// dialogue à plusieurs voix), mais le prompt supporte déjà les tags
// [chuchote] / [rires] documentés par Google directement dans le texte.
const geminiSpeechInput = (o) => ({
  temperature: 1,
  speakers: [{ speaker_id: "Speaker 1", voice_name: o.voice || GEMINI_VOICES[0].id }],
  dialogue_turns: [{ speaker_id: "Speaker 1", text: o.prompt }],
});

export const SPEECH_MODELS = [
  {
    id: "elevenlabs/text-to-speech-multilingual-v2",
    name: "ElevenLabs Multilingue",
    desc: "Voix naturelle, 29 langues, la plus fiable",
    vendor: "ElevenLabs",
    badge: "11L",
    tag: "NEW",
    voices: ELEVEN_VOICES,
    // Réglages fins exposés dans l'UI (stabilité/similarité/style/vitesse) —
    // "continuous" = curseur 0-1 libre. Pas de langue forcée : voir la note
    // sur `elevenSpeechInput` plus haut.
    stabilityMode: "continuous",
    // 12 crédits / 1000 caractères — tarif exact relevé sur kie.ai/pricing,
    // pas une estimation comme la plupart des autres modèles du fichier.
    cost: (o) => Math.max(0.5, Math.round((o.prompt || "").length * 0.012 * 10) / 10),
    buildInput: elevenSpeechInput,
  },
  {
    id: "elevenlabs/text-to-speech-turbo-2-5",
    name: "ElevenLabs Turbo",
    desc: "Deux fois moins cher, latence réduite",
    vendor: "ElevenLabs",
    badge: "11T",
    tag: "€",
    voices: ELEVEN_VOICES,
    stabilityMode: "continuous",
    supportsLanguage: true,
    cost: (o) => Math.max(0.5, Math.round((o.prompt || "").length * 0.006 * 10) / 10),
    buildInput: elevenSpeechInputWithLanguage,
  },
  {
    id: "elevenlabs/text-to-dialogue-v3",
    name: "ElevenLabs V3",
    desc: "Dialogue expressif, tags [rires] / [chuchote]…",
    vendor: "ElevenLabs",
    badge: "V3",
    voices: ELEVEN_VOICES,
    // V3 n'accepte QUE 0, 0.5 ou 1 pour `stability` (pas un curseur continu,
    // voir docs.kie.ai/market/elevenlabs/text-to-dialogue-v3) — trois choix
    // discrets plutôt qu'un slider libre.
    stabilityMode: "discrete",
    supportsLanguage: true,
    cost: (o) => Math.max(0.5, Math.round((o.prompt || "").length * 0.014 * 10) / 10),
    // Schéma différent des deux modèles ci-dessus : un tableau `dialogue`
    // plutôt que `text` + `voice` à plat. Un seul tour de parole exposé pour
    // l'instant (pas encore de constructeur de dialogue multi-voix dans
    // l'UI), mais stability/language_code sont bien les vrais réglages V3.
    buildInput: (o) => ({
      dialogue: [{ text: o.prompt, voice: o.voice || ELEVEN_VOICES[0].id }],
      stability: [0, 0.5, 1].includes(o.stability) ? o.stability : 0.5,
      ...(o.languageCode ? { language_code: o.languageCode } : {}),
    }),
  },
  {
    id: "google/gemini-3-1-flash-tts",
    name: "Gemini 3.1 Flash TTS",
    desc: "Expressif, tags [chuchote]/[rires], 70+ langues",
    vendor: "Google",
    badge: "G31",
    tag: "NEW",
    voices: GEMINI_VOICES,
    // Tarif kie.ai facturé au token (2 800 crédits/M tokens de sortie), pas
    // au caractère : aucun ratio caractères↔tokens audio n'est publié, donc
    // toujours une estimation — mais recalibrée le 14/09/2026 sur un point
    // réel observé (~500 caractères → 4,38 crédits, soit ≈0,00876 crédit/
    // caractère), plus fiable que le 0,006 d'origine qui n'était fondé sur
    // aucune mesure. Comme les autres tarifs incertains de ce fichier,
    // continue d'être recalibrée automatiquement dès la 1ère génération
    // (creditsConsumed).
    cost: (o) => Math.max(2, Math.round((o.prompt || "").length * 0.00876 * 10) / 10),
    buildInput: geminiSpeechInput,
  },
  {
    id: "google/gemini-2-5-pro-tts",
    name: "Gemini 2.5 Pro TTS",
    desc: "Rendu studio, adapté à la narration longue",
    vendor: "Google",
    badge: "G25",
    tag: "PREMIUM",
    voices: GEMINI_VOICES,
    // Même tarif kie.ai publié que Flash TTS (2 800/140 crédits par M
    // tokens) — même estimation recalibrée, voir le commentaire ci-dessus.
    cost: (o) => Math.max(2, Math.round((o.prompt || "").length * 0.00876 * 10) / 10),
    buildInput: geminiSpeechInput,
  },
];

/* ==========================================================================
   MUSIQUE (Suno — texte → chanson)
   ========================================================================== */

export const MUSIC_STYLES = [
  "Pop", "Rock", "Hip-Hop", "Électronique", "Lo-fi", "Cinématique",
  "Ambient", "Jazz", "Classique", "Folk", "R&B", "Reggaeton",
];

// Suno n'a pas de paramètre `language` dédié (vérifié sur docs.kie.ai/
// suno-api/generate-music — aucun champ de ce type dans le schéma) : la
// langue des paroles se pilote en la glissant dans `style`, un champ que
// Suno lit comme des indications de genre ET de rendu (« Pop », « acoustic »,
// mais aussi une langue). `hint` est ce qu'on ajoute réellement au style
// envoyé à l'API — en anglais, Suno étant entraîné très majoritairement sur
// des indications de style en anglais.
export const MUSIC_LANGUAGES = [
  { code: "", name: "Auto", hint: "" },
  { code: "fr", name: "Français", hint: "French lyrics" },
  { code: "en", name: "Anglais", hint: "English lyrics" },
  { code: "es", name: "Espagnol", hint: "Spanish lyrics" },
  { code: "de", name: "Allemand", hint: "German lyrics" },
  { code: "it", name: "Italien", hint: "Italian lyrics" },
  { code: "pt", name: "Portugais", hint: "Portuguese lyrics" },
  { code: "ja", name: "Japonais", hint: "Japanese lyrics" },
  { code: "ko", name: "Coréen", hint: "Korean lyrics" },
  { code: "ar", name: "Arabe", hint: "Arabic lyrics" },
  { code: "hi", name: "Hindi", hint: "Hindi lyrics" },
];

export const MUSIC_MODELS = [
  {
    // Un seul modèle exposé côté kie.ai pour le texte→musique (Suno) — pas
    // de variante i2i/i2v, `model` = ID envoyé tel quel à jobs/createTask
    // (voir docs.kie.ai/suno-api/generate-music). `input.model` est la
    // version Suno demandée, distincte du `model` kie.ai de premier niveau —
    // les deux existent dans le même payload. V6 est la version courante :
    // V5_5 (utilisée dans une première version de ce fichier, d'après une
    // page marketing kie.ai obsolète) est marquée « Discontinued » dans la
    // vraie doc technique — corrigé ici après vérification.
    id: "ai-music-api/generate",
    name: "Suno V6",
    desc: "Chanson avec tes paroles chantées, ou instrumentale",
    vendor: "Suno",
    badge: "SUNO",
    tag: "NEW",
    styles: MUSIC_STYLES,
    languages: MUSIC_LANGUAGES,
    maxRefs: 0,
    // 12 crédits par génération (kie.ai/pricing), fixe quel que soit le
    // style — plusieurs pistes sont rendues en un seul appel.
    cost: () => 12,
    buildInput: (o) => {
      const styleUtilise = o.style || MUSIC_STYLES[0];
      const langue = MUSIC_LANGUAGES.find((l) => l.code === o.languageCode);
      return {
        // custom_mode: true est nécessaire pour que `style` soit pris en
        // compte (en mode simple, custom_mode: false, kie.ai l'ignore
        // purement et simplement — vu sur la doc). Conséquence directe :
        // en mode chanté (instrumental: false), `prompt` sert de PAROLES
        // au sens strict, chantées telles quelles — pas d'un thème que
        // Suno développerait de son côté.
        prompt: o.prompt || "",
        custom_mode: true,
        instrumental: !!o.instrumental,
        model: "V6",
        style: langue?.hint ? `${styleUtilise}, ${langue.hint}` : styleUtilise,
        title: (o.prompt || styleUtilise || "Sans titre").slice(0, 80),
      };
    },
  },
];

/* ==========================================================================
   Coûts
   ========================================================================== */

// Identifie une config de coût. `modelId` est l'ID réellement envoyé à kie.ai
// (variante i2i/i2v quand il y a des références) car son prix peut différer.
export function costKey(modelId, model, opts) {
  if (model.durations) {
    return [
      modelId,
      opts.resolution ?? "-",
      opts.mode ?? "-",
      opts.duration,
      opts.audio ? "son" : "muet",
    ].join("|");
  }
  return `${modelId}|${opts.resolution}`;
}

/* ==========================================================================
   RETOUCHES — transforment une image existante au lieu de partir d'un prompt.
   Elles ne s'affichent pas dans le sélecteur de modèles mais dans le menu
   « … » d'une carte, et produisent une nouvelle entrée dans la galerie.
   ========================================================================== */

export const TRANSFORMS = [
  {
    id: "topaz/image-upscale",
    key: "upscale",
    name: "Agrandir",
    // Le facteur est choisi par l'utilisateur (2× ou 4×)
    options: [
      { value: "2", label: "2× — double la définition" },
      { value: "4", label: "4× — qualité maximale" },
    ],
    cost: (o) => (o.option === "4" ? 20 : 10),
    buildInput: (o) => ({ image_url: o.imageUrl, upscale_factor: o.option || "2" }),
  },
  {
    id: "recraft/remove-background",
    key: "removebg",
    name: "Détourer",
    cost: () => 1,
    buildInput: (o) => ({ image: o.imageUrl }),
  },
  {
    id: "ideogram/v3-edit",
    key: "erase",
    name: "Gomme magique",
    // Inpainting piloté par un masque peint dans le navigateur.
    // TURBO plutôt que BALANCED : moitié prix (3,5 vs 7 crédits) et
    // largement suffisant pour effacer un objet et reboucher le fond.
    cost: () => 3.5,
    buildInput: (o) => ({
      prompt: o.prompt || "clean background, seamless fill, no object",
      image_url: o.imageUrl,
      mask_url: o.maskUrl,
      rendering_speed: "TURBO",
    }),
  },
];

export function findTransform(key) {
  return TRANSFORMS.find((t) => t.key === key);
}

// Estimation en crédits pour UNE génération
export function estimateCost(model, opts) {
  try {
    return model.cost(opts) ?? 10;
  } catch {
    return 10;
  }
}

// Construit l'objet `input` exact + l'ID de modèle à envoyer (variante
// image-to-image / image-to-video si des références sont fournies).
// Seedance 2.0 : références multimodales de kie.ai (jusqu'à 9 images, 3 vidéos, 3 voix de 2 à 15 s,
// citées dans le prompt comme [Image1], [Video1], [Audio1]). Voir docs.kie.ai/market/bytedance/seedance-2.
function multiRefs(m) {
  if (!m) return {};
  return {
    ...(m.images?.length ? { reference_image_urls: m.images } : {}),
    ...(m.videos?.length ? { reference_video_urls: m.videos } : {}),
    ...(m.audios?.length ? { reference_audio_urls: m.audios } : {}),
  };
}

export function buildRequest(model, opts) {
  const refs = (opts.refs || []).filter(Boolean);
  const variant = refs.length ? model.i2iId || model.i2vId : null;
  return {
    model: variant || model.id,
    input: model.buildInput({ ...opts, refs }),
  };
}

// Les modèles « grsai/… » n'existent que pour l'app web (clé Grsai propre à
// chaque compte, lue depuis le navigateur) : le MCP, l'API REST et les
// Workflows envoient tout à kie.ai et ne doivent donc jamais les proposer.
export const KIE_IMAGE_MODELS = IMAGE_MODELS.filter((m) => m.provider !== "grsai");
