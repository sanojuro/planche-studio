// Préréglages e-commerce — formats publicitaires, prompts produit, déclinaisons.
//
// Module PUR : uniquement des données et des transformations. Aucun accès DOM,
// fetch ou localStorage — l'UI branche ce qu'elle veut.
//
// Rien ici n'est spécifique à un secteur ni à une marque : le produit est
// TOUJOURS une variable remplie par l'utilisateur. Le même préréglage doit
// fonctionner pour une paire de baskets, un pot de crème, une enceinte ou un
// paquet de café.
//
// Les objets produits ici s'emboîtent dans `buildRequest(model, o)` de
// lib/models.js : mêmes noms de champs (`prompt`, `ratio`, `resolution`,
// `refs`), plus `aspectRatio` (doublon de `ratio`) pour l'entrée de galerie.
//
// Chaîne d'usage typique :
//   buildJobs({ presetId, values, formatIds, model })  → [job, …]
//   toRequestOptions(job, { resolution, refs })        → opts
//   buildRequest(model, opts)                          → { model, input }

/* ==========================================================================
   1. FORMATS PUBLICITAIRES
   Ce que les régies exigent réellement, pas ce que les modèles proposent.
   `ratioFallbacks` existe parce que tous les modèles n'acceptent pas 4:5 :
   resolveAspectRatio() descend la liste jusqu'au premier ratio supporté.
   `safeArea` est en % de hauteur/largeur recouverts par l'interface.
   ========================================================================== */

export const AD_FORMATS = [
  {
    id: "meta-feed-45",
    label: "Meta — Feed 4:5",
    platform: "Meta",
    aspectRatio: "4:5",
    ratioFallbacks: ["4:5", "3:4", "2:3", "1:1"],
    width: 1080,
    height: 1350,
    // Le 4:5 occupe ~25 % de hauteur en plus que le 1:1 dans le fil : c'est le
    // format par défaut de toute campagne image sur Meta.
    usage: "Format n°1 en fil Facebook/Instagram. À lancer par défaut.",
    priority: 1,
  },
  {
    id: "meta-feed-11",
    label: "Meta — Feed 1:1",
    platform: "Meta",
    aspectRatio: "1:1",
    ratioFallbacks: ["1:1", "4:5", "4:3"],
    width: 1080,
    height: 1080,
    usage: "Carré passe-partout : fil, carrousel, et recadrable sans casse.",
    priority: 2,
  },
  {
    id: "meta-story-916",
    label: "Meta — Stories / Reels 9:16",
    platform: "Meta",
    aspectRatio: "9:16",
    ratioFallbacks: ["9:16", "2:3", "3:4"],
    width: 1080,
    height: 1920,
    usage: "Stories et Reels Instagram/Facebook, plein écran.",
    safeArea: { top: 14, bottom: 20, sides: 6 },
    priority: 1,
  },
  {
    id: "tiktok-916",
    label: "TikTok — 9:16",
    platform: "TikTok",
    aspectRatio: "9:16",
    ratioFallbacks: ["9:16", "2:3", "3:4"],
    width: 1080,
    height: 1920,
    usage: "Feed TikTok. L'interface mange plus de place que sur Meta.",
    // Colonne d'icônes à droite + pseudo et description en bas : zone morte large.
    safeArea: { top: 10, bottom: 26, sides: 8 },
    priority: 1,
  },
  {
    id: "meta-banner-169",
    label: "Meta — Bannière large",
    platform: "Meta",
    aspectRatio: "16:9",
    ratioFallbacks: ["16:9", "3:2", "4:3"],
    width: 1200,
    height: 628,
    // Meta recadre en 1.91:1 : ne rien mettre d'important dans les bandes
    // haute et basse d'un 16:9 généré.
    usage: "Colonne de droite, Audience Network, aperçu de lien. Recadré en 1.91:1.",
    safeArea: { top: 8, bottom: 8, sides: 0 },
    priority: 3,
  },
  {
    id: "shop-produit",
    label: "Boutique — Photo produit",
    platform: "Boutique",
    aspectRatio: "1:1",
    ratioFallbacks: ["1:1", "4:5", "4:3"],
    width: 2048,
    height: 2048,
    usage: "Galerie de fiche produit (Shopify, WooCommerce…). Carré, fond clair.",
    priority: 1,
  },
  {
    id: "shop-hero",
    label: "Boutique — Bannière d'accueil",
    platform: "Boutique",
    aspectRatio: "16:9",
    ratioFallbacks: ["16:9", "3:2", "21:9"],
    width: 2400,
    height: 1350,
    usage: "Haut de page d'accueil. Prévoir un côté vide pour le titre + bouton.",
    priority: 2,
  },
  {
    id: "shop-mobile-45",
    label: "Boutique — Section mobile 4:5",
    platform: "Boutique",
    aspectRatio: "4:5",
    ratioFallbacks: ["4:5", "3:4", "1:1"],
    width: 1080,
    height: 1350,
    usage: "Blocs de contenu de la fiche produit, lus surtout au mobile.",
    priority: 3,
  },
];

export const PLATFORMS = ["Meta", "TikTok", "Boutique"];

export function getFormat(id) {
  return AD_FORMATS.find((f) => f.id === id) || null;
}

export function formatsForPlatform(platform) {
  return AD_FORMATS.filter((f) => f.platform === platform);
}

// Formats regroupés par plateforme, prêts pour un <select> ou des onglets.
export function formatGroups() {
  return PLATFORMS.map((platform) => ({
    platform,
    formats: formatsForPlatform(platform).sort((a, b) => a.priority - b.priority),
  }));
}

// Le ratio à passer au modèle pour ce format. Un modèle qui ignore 4:5
// (Flux, Ideogram, Imagen…) reçoit le fallback le plus proche plutôt qu'une
// valeur refusée par l'API.
export function resolveAspectRatio(model, format) {
  const f = typeof format === "string" ? getFormat(format) : format;
  if (!f) return model?.aspectRatios?.[0] || "1:1";
  const dispo = model?.aspectRatios;
  if (!dispo) return f.aspectRatio;
  const chaine = f.ratioFallbacks?.length ? f.ratioFallbacks : [f.aspectRatio];
  return chaine.find((r) => dispo.includes(r)) || dispo.find((r) => r !== "auto") || dispo[0];
}

// true si le format sort exactement, false s'il a fallu se rabattre : l'UI peut
// prévenir « recadrage nécessaire » avant de dépenser les crédits.
export function isFormatExact(model, format) {
  const f = typeof format === "string" ? getFormat(format) : format;
  return !!f && resolveAspectRatio(model, f) === f.aspectRatio;
}

// Phrase à coller dans le prompt pour que le modèle laisse respirer les zones
// recouvertes par l'interface (icônes TikTok, pseudo, bouton d'appel à l'action).
export function safeAreaHint(format) {
  const f = typeof format === "string" ? getFormat(format) : format;
  if (!f?.safeArea) return "";
  const { top, bottom, sides } = f.safeArea;
  const parts = [];
  if (top) parts.push(`les ${top} % du haut`);
  if (bottom) parts.push(`les ${bottom} % du bas`);
  if (sides) parts.push(`une marge de ${sides} % sur les côtés`);
  return `Garde ${parts.join(", ")} de l'image libres de tout élément important : l'interface de la plateforme les recouvre.`;
}

/* ==========================================================================
   2. RÈGLES VISUELLES COMMUNES
   Appliquées à tous les prompts. Elles ne parlent que du visuel : le produit
   doit rester fidèle à sa référence, et rien ne doit être écrit dans l'image
   (les modèles orthographient mal le français — le texte est ajouté après).
   ========================================================================== */

export const REGLES_VISUELLES = [
  "reproduire le produit fidèlement d'après les images de référence : forme, proportions, matières, couleurs, étiquette",
  "aucun texte, mot, chiffre ou logo inventé dans l'image",
  "aucune déformation ni élément supplémentaire ajouté au produit",
];

const SUFFIXE_REGLES = "Contraintes strictes : " + REGLES_VISUELLES.join(" ; ") + ".";

/* ==========================================================================
   3. AMBIANCES ET SAISONS
   Variations d'un même préréglage : c'est la matière première des déclinaisons.
   Un test publicitaire compare des ambiances autant que des formats.
   ========================================================================== */

export const AMBIANCES = [
  {
    id: "studio-minimal",
    label: "Studio minimal",
    prompt: "fond uni neutre, lumière de studio diffuse, ombre portée courte et douce, aucun décor",
  },
  {
    id: "matin-clair",
    label: "Matin clair",
    prompt: "lumière naturelle du matin, blanche et douce, ombres longues et nettes, palette claire et aérée",
  },
  {
    id: "interieur-reel",
    label: "Intérieur réel",
    prompt: "intérieur habité et crédible, objets du quotidien en arrière-plan flou, lumière du jour par une fenêtre latérale",
  },
  {
    id: "soir-chaud",
    label: "Fin de journée",
    prompt: "lumière chaude de fin de journée, contraste doux, ambiance calme et intime, tons ambrés",
  },
  {
    id: "contraste-graphique",
    label: "Contraste graphique",
    prompt: "lumière dure et directionnelle, ombres franches et géométriques, aplat de couleur saturée, parti pris graphique assumé",
  },
  {
    id: "exterieur-naturel",
    label: "Extérieur naturel",
    prompt: "prise de vue en extérieur, lumière du jour, végétation ou matière minérale en arrière-plan, profondeur de champ réduite",
  },
  {
    id: "nocturne-neon",
    label: "Nocturne néon",
    prompt: "scène de nuit, éclairages colorés type néon, reflets sur les surfaces, contraste marqué, ambiance urbaine",
  },
];

export function getAmbiance(id) {
  return AMBIANCES.find((a) => a.id === id) || null;
}

// Saisons et temps forts commerciaux — utilisés par le préréglage saisonnier
// et déclinables comme les ambiances.
export const SAISONS = [
  { id: "printemps", label: "Printemps", prompt: "décor printanier léger, fleurs fraîches, lumière claire et verte" },
  { id: "ete", label: "Été", prompt: "décor estival, lumière forte de plein soleil, ombres nettes, tons chauds et sable" },
  { id: "automne", label: "Automne", prompt: "décor automnal, feuilles sèches, textures de laine, lumière basse et dorée" },
  { id: "hiver", label: "Hiver", prompt: "décor hivernal, textures épaisses, lumière froide et douce, palette blanche et bleutée" },
  { id: "fetes", label: "Fêtes de fin d'année", prompt: "décor de fêtes sobre, guirlande lumineuse floue en arrière-plan, matières satinées, reflets dorés" },
  { id: "soldes", label: "Promotion / soldes", prompt: "aplat de couleur vive et saturée, composition graphique et dynamique, énergie commerciale sans surcharge" },
];

export function getSaison(id) {
  return SAISONS.find((s) => s.id === id) || null;
}

/* ==========================================================================
   4. PRÉRÉGLAGES DE PROMPT
   `template` utilise des {variables} remplies par `vars`. La variable
   `produit` est présente partout : c'est elle qui rend les préréglages
   réutilisables d'une marque à l'autre.
   `refs` indique à l'UI si une photo produit de référence est indispensable :
   sans elle, le modèle invente un objet inutilisable en publicité.
   ========================================================================== */

const VAR_PRODUIT = {
  key: "produit",
  label: "Produit",
  // « le produit » donnait « Photographie packshot de le produit » : les
  // gabarits sont écrits avec « de » devant la variable. « mon produit » se
  // lit correctement partout et dit bien qu'il s'agit de celui de l'utilisateur.
  defaut: "mon produit",
  aide: "Décris-le en quelques mots (« une paire de baskets blanches en cuir », « un pot de crème en verre ambré »). Avec une image de référence, le modèle copie le vrai produit.",
};

export const PROMPT_PRESETS = [
  {
    id: "packshot",
    label: "Packshot studio",
    categorie: "Produit",
    desc: "Le produit seul, fond neutre, lumière propre. La photo de base de toute fiche produit.",
    refs: "requis",
    formatsConseilles: ["shop-produit", "meta-feed-11", "meta-feed-45"],
    vars: [
      VAR_PRODUIT,
      { key: "fond", label: "Fond", defaut: "gris clair neutre, uni" },
      { key: "cadrage", label: "Cadrage", defaut: "produit entier, centré, avec de l'air autour" },
      { key: "angle", label: "Angle de prise de vue", defaut: "trois quarts, légèrement au-dessus de la ligne d'horizon" },
    ],
    template:
      "Photographie packshot e-commerce de {produit}, reproduit à l'identique d'après les images de référence. " +
      "Fond {fond}, sans dégradé marqué. Lumière de studio douce et enveloppante, un point lumineux principal, ombre portée courte et réaliste sous le produit. " +
      "Reflets maîtrisés sur les surfaces brillantes, matières et couleurs fidèles, détails et marquages nets et lisibles. " +
      "Prise de vue {angle}. Cadrage : {cadrage}. Rendu photographique haute définition, produit net sur toute sa profondeur.",
  },
  {
    id: "situation",
    label: "Produit en situation",
    categorie: "Produit",
    desc: "Le produit posé là où il sert vraiment. Le rend tangible et donne son échelle.",
    // Un packshot ne dit ni la taille ni l'usage : la mise en situation est ce
    // qui lève le doute « à quoi ça ressemble chez moi ».
    refs: "requis",
    formatsConseilles: ["meta-feed-45", "meta-story-916", "shop-mobile-45"],
    vars: [
      VAR_PRODUIT,
      { key: "lieu", label: "Lieu d'usage", defaut: "un intérieur clair et contemporain" },
      { key: "support", label: "Support", defaut: "une table en bois clair" },
      { key: "decor", label: "Décor secondaire", defaut: "quelques objets du quotidien, légèrement flous" },
    ],
    template:
      "Photographie lifestyle de {produit}, reproduit à l'identique d'après les images de référence, mis en situation dans {lieu}, posé sur {support}. " +
      "En arrière-plan : {decor}, en faible profondeur de champ. Lumière naturelle latérale, ombres douces et réelles. " +
      "Scène crédible et vécue, légèrement imparfaite, jamais un décor de catalogue. Le produit reste l'élément le plus net et le plus lisible du cadre. " +
      "Rendu photo réaliste au 50 mm.",
  },
  {
    id: "macro",
    label: "Détail / macro",
    categorie: "Produit",
    desc: "Gros plan sur une matière, une finition, une texture. Justifie le prix mieux qu'un argument.",
    refs: "requis",
    formatsConseilles: ["meta-feed-11", "tiktok-916", "shop-mobile-45"],
    vars: [
      VAR_PRODUIT,
      { key: "detail", label: "Détail à montrer", defaut: "la matière et la finition de surface" },
      { key: "fond", label: "Fond", defaut: "neutre et sombre, hors mise au point" },
    ],
    template:
      "Macrophotographie de {produit} : très gros plan sur {detail}, d'après les images de référence. " +
      "Faible profondeur de champ, lumière rasante qui révèle le relief, le grain et les reflets de la matière. " +
      "Fond {fond}, aucun élément parasite dans le cadre. " +
      "Rendu photographique ultra net sur la zone de détail, qualité macro professionnelle.",
  },
  {
    id: "lifestyle",
    label: "Produit utilisé (lifestyle)",
    categorie: "Publicité",
    desc: "Une personne se sert du produit ou le porte. Montre le bénéfice plutôt que l'objet.",
    refs: "requis",
    formatsConseilles: ["meta-feed-45", "meta-story-916", "shop-hero"],
    vars: [
      VAR_PRODUIT,
      { key: "personne", label: "Personne", defaut: "une personne d'une trentaine d'années, allure naturelle" },
      { key: "action", label: "Action", defaut: "en train d'utiliser le produit, geste naturel et non figé" },
      { key: "lieu", label: "Lieu", defaut: "un intérieur lumineux" },
    ],
    template:
      "Photographie lifestyle : {personne}, {action}, dans {lieu}. " +
      "{produit} est reproduit à l'identique d'après les images de référence, bien visible et net, orienté vers l'objectif. " +
      "Attitude détendue et crédible, regard hors champ, lumière naturelle. Aucune pose de catalogue, aucun sourire forcé. " +
      "Rendu photographique éditorial, mise au point sur le produit et les mains.",
  },
  {
    id: "ugc",
    label: "Style UGC (photo au smartphone)",
    categorie: "Publicité",
    desc: "Photo « prise par un client ». Le format qui performe le mieux en acquisition payante.",
    // Une image trop propre est lue comme « de la pub » et perd l'effet de
    // recommandation : les imperfections sont volontaires.
    refs: "requis",
    formatsConseilles: ["tiktok-916", "meta-story-916", "meta-feed-45"],
    vars: [
      VAR_PRODUIT,
      { key: "personne", label: "Personne", defaut: "une personne d'une trentaine d'années, tenue ordinaire" },
      { key: "lieu", label: "Lieu", defaut: "un intérieur d'appartement ordinaire" },
      { key: "geste", label: "Geste", defaut: "tient le produit face à l'objectif, à hauteur de poitrine" },
    ],
    template:
      "Photo façon contenu utilisateur, prise au smartphone, dans {lieu}. {personne} {geste}. " +
      "Le produit est {produit}, reproduit à l'identique d'après les images de référence, bien visible et marquages lisibles. " +
      "Lumière ambiante réelle et un peu inégale, balance des blancs imparfaite, léger grain numérique, cadrage spontané pas parfaitement droit. " +
      "Aucune retouche, aucun éclairage de studio, aucun rendu publicitaire : l'image doit ressembler à une photo postée par un vrai client.",
  },
  {
    id: "flatlay",
    label: "Mise à plat (flat lay)",
    categorie: "Publicité",
    desc: "Vue du dessus, produit et accessoires alignés. Idéal pour montrer une gamme ou un usage complet.",
    refs: "requis",
    formatsConseilles: ["meta-feed-11", "meta-feed-45", "shop-mobile-45"],
    vars: [
      VAR_PRODUIT,
      { key: "objets", label: "Objets autour", defaut: "deux ou trois accessoires liés à l'usage du produit" },
      { key: "fond", label: "Fond", defaut: "une surface mate en pierre claire" },
    ],
    template:
      "Photographie à plat vue du dessus, strictement à la verticale, sur {fond}. Composition : {produit}, reproduit à l'identique d'après les images de référence, entouré de {objets}. " +
      "Objets espacés, alignés avec soin, beaucoup de vide entre eux. Lumière naturelle douce venant du haut, ombres portées légères. " +
      "Palette réduite et cohérente. Rendu photo réaliste, produit principal parfaitement net.",
  },
  {
    id: "gamme",
    label: "Gamme / variantes",
    categorie: "Produit",
    desc: "Plusieurs déclinaisons côte à côte. Sert les pages collection et les carrousels.",
    refs: "requis",
    formatsConseilles: ["meta-feed-11", "shop-hero", "meta-banner-169"],
    vars: [
      VAR_PRODUIT,
      { key: "variantes", label: "Variantes à montrer", defaut: "trois coloris différents" },
      { key: "disposition", label: "Disposition", defaut: "alignées côte à côte, espacées régulièrement" },
      { key: "fond", label: "Fond", defaut: "aplat neutre clair" },
    ],
    template:
      "Photographie produit de gamme : {variantes} de {produit}, reproduites à l'identique d'après les images de référence, {disposition} sur un fond {fond}. " +
      "Éclairage de studio identique sur chaque exemplaire, ombres portées cohérentes, aucune différence de perspective entre les produits. " +
      "Composition symétrique et rigoureuse, beaucoup d'air autour du groupe. Rendu photographique haute définition, chaque produit net et lisible.",
  },
  {
    id: "aplat-texte",
    label: "Fond publicitaire (place pour le texte)",
    categorie: "Publicité",
    desc: "Produit décalé sur un aplat, une zone laissée vide pour l'accroche ajoutée ensuite.",
    // Les modèles écrivent mal le français : on génère l'image, le texte est
    // posé après dans un éditeur — plus fiable, et modifiable sans regénérer.
    refs: "requis",
    formatsConseilles: ["meta-feed-45", "meta-story-916", "shop-hero"],
    vars: [
      VAR_PRODUIT,
      { key: "couleur", label: "Couleur de l'aplat", defaut: "beige sable, uni" },
      { key: "zoneTexte", label: "Zone laissée vide", defaut: "la moitié haute" },
    ],
    template:
      "Composition publicitaire : {produit}, reproduit à l'identique d'après les images de référence, posé en bas de cadre sur un aplat de couleur {couleur}. " +
      "{zoneTexte} de l'image reste entièrement vide et unie, sans objet ni motif, réservée à l'ajout d'un texte ultérieur. " +
      "Éclairage de studio propre, ombre portée douce, produit légèrement décentré. Composition graphique, calme, haut de gamme. Rendu photographique.",
  },
  {
    id: "saisonnier",
    label: "Mise en scène saisonnière",
    categorie: "Publicité",
    desc: "Le produit habillé d'un temps fort commercial. À décliner sur toute l'année.",
    refs: "requis",
    formatsConseilles: ["meta-feed-45", "meta-story-916", "shop-hero"],
    vars: [
      VAR_PRODUIT,
      {
        key: "saison",
        label: "Temps fort",
        defaut: "décor de fêtes sobre, guirlande lumineuse floue en arrière-plan, matières satinées, reflets dorés",
        options: SAISONS.map((s) => ({ value: s.prompt, label: s.label })),
      },
      { key: "fond", label: "Support", defaut: "une surface mate neutre" },
    ],
    template:
      "Photographie produit mise en scène sur {fond} : {produit}, reproduit à l'identique d'après les images de référence, dans un décor thématique — {saison}. " +
      "Le décor reste secondaire et n'encombre jamais le produit, qui occupe le centre visuel et reste parfaitement net. " +
      "Lumière soignée cohérente avec l'ambiance, ombres douces. Rendu photographique haut de gamme.",
  },
  {
    id: "fond-vide",
    label: "Décor sans produit",
    categorie: "Publicité",
    desc: "Un arrière-plan seul, prêt à recevoir un produit détouré ou un texte en post-production.",
    refs: "optionnel",
    formatsConseilles: ["meta-feed-45", "meta-story-916", "shop-hero"],
    vars: [
      { key: "decor", label: "Décor", defaut: "une surface en pierre claire et un mur clair en arrière-plan" },
      { key: "lumiere", label: "Lumière", defaut: "naturelle et latérale, ombres douces" },
      { key: "zoneVide", label: "Zone à laisser vide", defaut: "le centre du cadre" },
    ],
    template:
      "Arrière-plan photographique sans aucun produit ni personnage : {decor}. Lumière {lumiere}. " +
      "{zoneVide} reste parfaitement vide et dégagé, prêt à accueillir un élément ajouté en post-production. " +
      "Composition sobre, aucun objet distrayant, aucune texture agressive. Rendu photographique réaliste.",
  },
];

export function getPreset(id) {
  return PROMPT_PRESETS.find((p) => p.id === id) || null;
}

export function presetCategories() {
  return [...new Set(PROMPT_PRESETS.map((p) => p.categorie))];
}

// Valeurs par défaut d'un préréglage — pour préremplir un formulaire.
export function defaultValues(preset) {
  const p = typeof preset === "string" ? getPreset(preset) : preset;
  if (!p) return {};
  return Object.fromEntries(p.vars.map((v) => [v.key, v.defaut]));
}

function remplir(modele, valeurs) {
  return modele.replace(/\{(\w+)\}/g, (_, cle) => String(valeurs[cle] ?? "").trim());
}

// Recolle les morceaux : espaces multiples écrasés, pas d'espace avant une
// virgule ou un point, mais un espace insécable-like conservé avant « : » et
// « ; » (typographie française — un prompt propre reste un prompt lisible).
const nettoyer = (s) =>
  s
    .replace(/\s+/g, " ")
    .replace(/\s+([,.])/g, "$1")
    .replace(/\s*([;:])/g, " $1")
    .trim();

/**
 * Construit le prompt final d'un préréglage.
 * @param {string|object} preset   id ou objet préréglage
 * @param {object}  values         valeurs des variables (les manquantes prennent le défaut)
 * @param {object} [opts]
 * @param {string|object} [opts.format]    format publicitaire → consigne de zone sûre
 * @param {string|object} [opts.ambiance]  ambiance → phrase de lumière/décor
 * @param {string} [opts.extra]            consignes libres de l'utilisateur
 * @param {boolean} [opts.guardrails=true] suffixe de règles visuelles
 */
export function buildPrompt(preset, values, opts) {
  const p = typeof preset === "string" ? getPreset(preset) : preset;
  if (!p) return "";
  // `opts = {}` en paramètre par défaut ne couvre PAS un `null` explicite, que
  // du code appelant produit facilement (`opts` optionnel non renseigné).
  const { format, ambiance, extra, guardrails } = opts || {};

  const v = { ...defaultValues(p), ...(values || {}) };

  const amb = typeof ambiance === "string" ? getAmbiance(ambiance) : ambiance;

  const morceaux = [
    remplir(p.template, v),
    amb ? `Ambiance : ${amb.prompt}.` : "",
    format ? safeAreaHint(format) : "",
    (extra || "").trim(),
    // Pas de contraintes produit sur un décor sans produit : le prompt disait
    // « arrière-plan sans aucun produit » PUIS « reproduire le produit
    // fidèlement d'après les références ». Deux consignes contradictoires.
    (guardrails ?? p.refs !== "optionnel") ? SUFFIXE_REGLES : "",
  ];
  return nettoyer(morceaux.filter(Boolean).join(" "));
}

/* ==========================================================================
   5. DÉCLINAISONS
   Un « job » = une génération prête à partir. C'est le produit fini du module :
   l'UI n'a plus qu'à boucler dessus, comme sur les statics.
   ========================================================================== */

/**
 * Décline un préréglage sur plusieurs formats et/ou ambiances.
 * @returns {Array<{id,label,presetId,formatId,format,ambianceId,prompt,ratio,aspectRatio,exact}>}
 */
export function buildJobs({
  presetId,
  values = {},
  formatIds = [],
  ambianceIds = [],
  model = null,
  extra = "",
} = {}) {
  const preset = getPreset(presetId);
  if (!preset) return [];

  const formats = (formatIds.length ? formatIds : preset.formatsConseilles)
    .map(getFormat)
    .filter(Boolean);
  // Aucune ambiance choisie → une seule passe, celle du template nu.
  const ambiances = ambianceIds.length ? ambianceIds.map(getAmbiance).filter(Boolean) : [null];

  const jobs = [];
  for (const format of formats) {
    for (const ambiance of ambiances) {
      const ratio = model ? resolveAspectRatio(model, format) : format.aspectRatio;
      jobs.push({
        id: `${preset.id}--${format.id}${ambiance ? `--${ambiance.id}` : ""}`,
        label: `${preset.label} · ${format.label}${ambiance ? ` · ${ambiance.label}` : ""}`,
        presetId: preset.id,
        formatId: format.id,
        format,
        ambianceId: ambiance?.id || null,
        prompt: buildPrompt(preset, values, { format, ambiance, extra }),
        ratio,
        aspectRatio: ratio,
        exact: ratio === format.aspectRatio,
      });
    }
  }
  return jobs;
}

/**
 * Traduit un job en options pour `buildRequest(model, opts)` de lib/models.js.
 * `refs` sont des URLs déjà uploadées (kie.ai), comme partout ailleurs dans l'app.
 */
export function toRequestOptions(job, { resolution, refs = [], duration, mode, audio } = {}) {
  return {
    prompt: job.prompt,
    ratio: job.ratio,
    aspectRatio: job.aspectRatio,
    resolution,
    refs: refs.filter(Boolean),
    ...(duration != null ? { duration } : {}),
    ...(mode != null ? { mode } : {}),
    ...(audio != null ? { audio } : {}),
  };
}

/* ==========================================================================
   6. PACKS DE TEST
   Combinaisons prêtes à lancer. Un test publicitaire n'a de valeur que s'il
   fait varier UNE chose à la fois : chaque pack précise ce qu'il compare.
   ========================================================================== */

export const TEST_PACKS = [
  {
    id: "lancement-meta",
    label: "Lancement Meta",
    compare: "4 traitements visuels différents, tous en 4:5",
    pourquoi:
      "Première question à trancher : quel type d'image accroche — le produit seul, en situation, utilisé, ou une photo de client.",
    blocs: [
      { presetId: "packshot", formatIds: ["meta-feed-45"] },
      { presetId: "situation", formatIds: ["meta-feed-45"] },
      { presetId: "lifestyle", formatIds: ["meta-feed-45"] },
      { presetId: "ugc", formatIds: ["meta-feed-45"] },
    ],
  },
  {
    id: "tous-placements",
    label: "Un visuel, tous les placements",
    compare: "le même visuel décliné sur chaque emplacement",
    pourquoi:
      "Une créa qui marche doit exister en fil, en story et sur TikTok : recadrer à la main casse les compositions.",
    blocs: [
      {
        presetId: "situation",
        formatIds: ["meta-feed-45", "meta-feed-11", "meta-story-916", "tiktok-916"],
      },
    ],
  },
  {
    id: "ugc-ambiances",
    label: "UGC — 4 ambiances",
    compare: "4 lumières et décors pour le même cadrage UGC",
    pourquoi:
      "En UGC, c'est le contexte qui crédibilise. On cherche celui qui ressemble le plus au quotidien de la cible.",
    blocs: [
      {
        presetId: "ugc",
        formatIds: ["tiktok-916"],
        ambianceIds: ["matin-clair", "interieur-reel", "soir-chaud", "nocturne-neon"],
      },
    ],
  },
  {
    id: "fiche-produit",
    label: "Fiche produit complète",
    compare: "la galerie d'une fiche, du packshot au détail",
    pourquoi:
      "Packshot pour la vignette, détail pour la qualité perçue, mise à plat pour l'usage, gamme pour les variantes.",
    blocs: [
      { presetId: "packshot", formatIds: ["shop-produit"] },
      { presetId: "macro", formatIds: ["shop-produit"] },
      { presetId: "flatlay", formatIds: ["shop-mobile-45"] },
      { presetId: "gamme", formatIds: ["shop-mobile-45"] },
    ],
  },
  {
    id: "fonds-copy",
    label: "Fonds prêts pour l'accroche",
    compare: "3 emplacements de zone de texte",
    pourquoi:
      "Le texte est ajouté après coup (les modèles écrivent mal le français) : on produit les fonds correspondants.",
    blocs: [
      {
        presetId: "aplat-texte",
        formatIds: ["meta-feed-45", "meta-story-916", "shop-hero"],
      },
    ],
  },
  {
    id: "angles-packshot",
    label: "Packshot — 3 ambiances",
    compare: "3 traitements de lumière sur le même packshot",
    pourquoi:
      "Même produit, même cadrage : seul le parti pris lumineux change. C'est le test le plus propre à lire.",
    blocs: [
      {
        presetId: "packshot",
        formatIds: ["meta-feed-11"],
        ambianceIds: ["studio-minimal", "contraste-graphique", "matin-clair"],
      },
    ],
  },
];

export function getTestPack(id) {
  return TEST_PACKS.find((p) => p.id === id) || null;
}

/**
 * Déploie un pack en liste de jobs.
 * @param {string} packId
 * @param {object} [opts]
 * @param {object} [opts.values]  valeurs de variables partagées par tous les blocs
 * @param {object} [opts.model]   modèle cible (pour résoudre les ratios)
 * @param {string} [opts.extra]   consignes libres appliquées partout
 */
export function buildPackJobs(packId, { values = {}, model = null, extra = "" } = {}) {
  const pack = getTestPack(packId);
  if (!pack) return [];
  return pack.blocs.flatMap((bloc) =>
    buildJobs({
      presetId: bloc.presetId,
      values,
      formatIds: bloc.formatIds,
      ambianceIds: bloc.ambianceIds || [],
      model,
      extra,
    })
  );
}

// Nombre de générations d'un pack, pour afficher le coût avant de lancer :
//   countPackJobs(id, model) * estimateCost(model, { resolution })
export function countPackJobs(packId, model = null) {
  return buildPackJobs(packId, { model }).length;
}
