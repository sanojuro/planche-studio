// Constructeur de carrousel produit — suite de slides, chacune avec un rôle
// narratif, qui devient une génération d'image.
//
// Module PUR : données + transformations. Aucun DOM, aucun fetch, aucun
// localStorage. Toutes les fonctions de manipulation sont IMMUABLES (elles
// renvoient un nouveau carrousel), pour se brancher directement sur un
// useState React sans copie manuelle.
//
// Ce module ne réécrit RIEN de lib/ecom.js : il s'en sert comme grammaire
// visuelle. Un rôle de slide est soit un préréglage ecom existant habillé
// d'une intention narrative, soit — quand ecom n'a pas la figure de style
// (avant/après, comparatif, démonstration) — un gabarit maison passé au même
// buildPrompt(). Résultat : les garde-fous de fidélité produit, les zones
// sûres, les ambiances et le nettoyage typographique sont partagés.
//
// Chaîne d'usage typique :
//   defaultCarousel({ produit })                → carrousel
//   addSlide / removeSlide / moveSlide / …      → carrousel (nouvel objet)
//   buildCarouselJobs(carrousel, { model })     → [job, …]
//   slideRequestOptions(job, { resolution, refs }) → opts
//   buildRequest(model, opts)                   → { model, input }

import {
  getPreset,
  getFormat,
  getAmbiance,
  defaultValues,
  buildPrompt,
  resolveAspectRatio,
  toRequestOptions,
} from "./ecom";
import { estimateCost } from "./models";

/* ==========================================================================
   1. RÔLES DE SLIDE
   Un carrousel qui convertit n'est pas une galerie : c'est un argumentaire
   ordonné. Chaque rôle répond à une question que l'acheteur se pose à ce
   moment précis du défilement — d'où le champ `consigne`, qui dit au modèle
   ce que l'image doit faire, pas seulement ce qu'elle doit montrer.

   Champs :
     presetId    préréglage lib/ecom.js servant de grammaire visuelle
     template    gabarit maison quand aucun préréglage ecom ne convient
     valeurs     valeurs de variables imposées par le rôle (surchargeables)
     consigne    intention narrative, ajoutée aux consignes libres du prompt
     amorce      phrase qui introduit le contexte saisi par l'utilisateur
     contexte    contexte par défaut, volontairement générique (tous secteurs)
   ========================================================================== */

// Récupéré depuis ecom plutôt que recopié : libellé et aide restent alignés
// si le préréglage produit évolue là-bas.
const VAR_PRODUIT = getPreset("packshot")?.vars?.find((v) => v.key === "produit") || {
  key: "produit",
  label: "Produit",
  defaut: "le produit",
};

export const SLIDE_ROLES = [
  {
    id: "accroche",
    label: "Accroche produit",
    categorie: "Ouverture",
    desc: "Le visuel d'ouverture qui arrête le défilement. Produit lisible en une fraction de seconde.",
    // Base « aplat + zone vide » : sur un carrousel, l'accroche est presque
    // toujours surmontée d'un texte ajouté après coup (les modèles
    // orthographient mal le français), il faut donc lui réserver la place.
    presetId: "aplat-texte",
    valeurs: { zoneTexte: "la moitié haute" },
    consigne:
      "Première image d'un carrousel : elle doit arrêter le défilement — composition très simple, sujet identifiable instantanément, contraste marqué entre le produit et le fond.",
    amorce: "À mettre en avant en priorité :",
    contexte: "le produit seul, mis en valeur, sans détail secondaire qui disperse le regard",
    formatsConseilles: ["meta-feed-45", "meta-feed-11", "shop-mobile-45"],
  },
  {
    id: "objection",
    label: "Lever l'objection",
    categorie: "Conviction",
    desc: "Montre à l'œil nu que la crainte qui bloque l'achat ne tient pas.",
    // Aucun préréglage ecom ne couvre la démonstration : c'est un plan de
    // preuve, ni packshot ni lifestyle.
    template:
      "Photographie de démonstration : gros plan sur {demonstration}, avec {produit} reproduit à l'identique d'après les images de référence. " +
      "La preuve doit être immédiatement visible à l'œil nu, sans schéma ni annotation. Fond {fond}, aucun élément parasite. " +
      "Lumière franche et lisible qui met en évidence exactement ce qui est démontré. Rendu photographique net, presque documentaire.",
    vars: [
      VAR_PRODUIT,
      {
        key: "demonstration",
        label: "Ce qui est démontré",
        defaut: "le geste ou le détail qui prouve que la crainte de l'acheteur est infondée",
      },
      { key: "fond", label: "Fond", defaut: "neutre et clair, uni" },
    ],
    consigne:
      "Cette image répond à la raison n°1 de ne pas acheter : elle doit rendre la réponse évidente sans qu'un mot soit nécessaire.",
    amorce: "Objection client à désamorcer :",
    contexte: "le doute le plus fréquent avant l'achat de ce type de produit",
    formatsConseilles: ["meta-feed-45", "meta-feed-11"],
  },
  {
    id: "avant-apres",
    label: "Avant / après",
    categorie: "Preuve",
    desc: "Deux moitiés, un seul changement. La démonstration la plus lue d'un carrousel.",
    // Le piège classique : le modèle change aussi le cadrage, la lumière ou
    // le fond, et la comparaison ne prouve plus rien. D'où l'insistance sur
    // l'identité stricte des deux moitiés.
    template:
      "Image comparative avant / après, en deux moitiés côte à côte séparées par une fine ligne verticale nette au centre. " +
      "À gauche : {avant}. À droite : {apres}. " +
      "Cadrage, distance, angle, fond et lumière rigoureusement identiques des deux côtés — seul l'état comparé change. " +
      "Le produit — {produit} — est reproduit à l'identique d'après les images de référence dans les deux moitiés. " +
      "Aucun libellé, aucune flèche, aucune mention écrite : la différence doit se lire à l'œil nu. Rendu photographique réaliste.",
    vars: [
      VAR_PRODUIT,
      { key: "avant", label: "État « avant »", defaut: "la situation avant l'utilisation du produit" },
      { key: "apres", label: "État « après »", defaut: "la même situation après utilisation du produit" },
    ],
    consigne:
      "Comparaison honnête et crédible : un écart visible mais plausible, jamais un résultat spectaculaire irréaliste.",
    amorce: "Transformation à montrer :",
    contexte: "le changement concret obtenu grâce au produit",
    formatsConseilles: ["meta-feed-11", "meta-feed-45"],
  },
  {
    id: "usage",
    label: "Projection dans l'usage",
    categorie: "Désir",
    desc: "À quoi ressemble la vie avec le produit. L'acheteur doit se voir dedans.",
    presetId: "lifestyle",
    consigne:
      "L'acheteur doit pouvoir se projeter : scène ordinaire et crédible de son quotidien, pas une image de catalogue.",
    amorce: "Moment de vie à représenter :",
    contexte: "un moment ordinaire de la journée où le produit sert vraiment",
    formatsConseilles: ["meta-feed-45", "meta-story-916"],
  },
  {
    id: "preuve",
    label: "Preuve factuelle",
    categorie: "Preuve",
    desc: "Composition, mesures, certifications : ce qui est réellement dans le produit.",
    // Les chiffres, labels et certifications sont ajoutés en post-production :
    // laisser le modèle les écrire produit systématiquement des mentions
    // fausses, donc juridiquement dangereuses.
    template:
      "Photographie documentaire de {produit}, reproduit à l'identique d'après les images de référence, présenté sur {support}, " +
      "entouré de {elements} disposés à plat, bien séparés et alignés avec rigueur. " +
      "Composition méthodique, presque scientifique, beaucoup de vide entre les éléments. " +
      "Lumière neutre et homogène, ombres minimales, couleurs exactes, netteté sur toute l'image. " +
      "Aucune étiquette, aucun chiffre, aucun tableau ni pictogramme ajouté : seuls les objets réels sont montrés. Rendu photographique haute définition.",
    vars: [
      VAR_PRODUIT,
      {
        key: "elements",
        label: "Éléments à montrer",
        defaut: "les composants ou matières premières qui entrent dans le produit",
      },
      { key: "support", label: "Support", defaut: "une surface mate blanche" },
    ],
    consigne:
      "Image d'autorité : elle doit donner le sentiment que rien n'est caché. Sobriété totale, aucune fioriture.",
    amorce: "Élément factuel à rendre visible :",
    contexte: "ce qui compose réellement le produit",
    formatsConseilles: ["meta-feed-11", "shop-mobile-45"],
  },
  {
    id: "garantie",
    label: "Garantie / risque zéro",
    categorie: "Conclusion",
    desc: "Le produit prêt à être reçu, avec une zone vide pour le badge de garantie.",
    presetId: "aplat-texte",
    valeurs: { zoneTexte: "la moitié basse", couleur: "clair et rassurant, uni" },
    consigne:
      "Image de réassurance juste avant l'achat : impression de sérieux, de soin et de solidité. La zone vide accueillera le badge de garantie ajouté après.",
    amorce: "Engagement à illustrer :",
    contexte: "un produit soigné, prêt à être reçu et essayé sans risque",
    formatsConseilles: ["meta-feed-45", "meta-feed-11"],
  },
  {
    id: "temoignages",
    label: "Témoignages",
    categorie: "Preuve",
    desc: "Une photo de client, façon contenu spontané. Le texte de l'avis est posé après.",
    // Le style UGC est volontaire : une image trop propre est lue comme « de
    // la pub » et perd l'effet de recommandation entre pairs.
    presetId: "ugc",
    consigne:
      "L'image doit ressembler à une photo envoyée par un vrai client : imperfection assumée, aucun rendu publicitaire. De la place autour du sujet pour poser l'avis écrit ensuite.",
    amorce: "Profil et situation du client à représenter :",
    contexte: "une personne ordinaire, chez elle, qui vient de recevoir le produit",
    formatsConseilles: ["meta-feed-45", "tiktok-916"],
  },

  /* --- Rôles complémentaires : jamais dans le modèle par défaut, mais
     indispensables selon le produit (technique, mode, coffret…). --- */

  {
    id: "detail-matiere",
    label: "Détail matière",
    categorie: "Désir",
    desc: "Gros plan sur une finition. Justifie le prix mieux qu'un argument écrit.",
    presetId: "macro",
    consigne:
      "Image de qualité perçue : le grain, le relief et la finition doivent se deviner au toucher rien qu'en regardant.",
    amorce: "Détail à isoler :",
    contexte: "la finition qui distingue ce produit d'un équivalent bas de gamme",
    formatsConseilles: ["meta-feed-11", "shop-mobile-45"],
  },
  {
    id: "comparatif",
    label: "Comparatif",
    categorie: "Conviction",
    desc: "Le produit face à l'alternative que l'acheteur envisage.",
    template:
      "Photographie comparative : {produit}, reproduit à l'identique d'après les images de référence, placé à droite du cadre, " +
      "face à {alternative} placé à gauche. Fond {fond} identique derrière les deux, même lumière, même angle, même échelle, même distance. " +
      "La différence de {critere} doit se voir directement sur l'image, sans explication. " +
      "Aucune marque tierce, aucun logo, aucun libellé écrit. Rendu photographique net et neutre.",
    vars: [
      VAR_PRODUIT,
      {
        key: "alternative",
        label: "Alternative comparée",
        defaut: "la solution générique que les gens utilisent habituellement, sans marque identifiable",
      },
      { key: "critere", label: "Critère comparé", defaut: "qualité et de finition" },
      { key: "fond", label: "Fond", defaut: "gris clair neutre, uni" },
    ],
    consigne:
      "Comparaison loyale : l'alternative est montrée sans caricature ni marque reconnaissable, seul l'écart réel doit parler.",
    amorce: "Comparaison à établir :",
    contexte: "ce que l'acheteur utilise aujourd'hui à la place",
    formatsConseilles: ["meta-feed-11", "meta-feed-45"],
  },
  {
    id: "mode-emploi",
    label: "Mode d'emploi",
    categorie: "Conviction",
    desc: "Un geste isolé par slide. Lève la peur que ce soit compliqué.",
    template:
      "Photographie d'un geste d'utilisation isolé : {geste}, avec {produit} reproduit à l'identique d'après les images de référence. " +
      "Une seule action visible, mains cadrées serrées, {lieu} en arrière-plan très flou. " +
      "Lumière claire et neutre, lecture immédiate du geste, produit parfaitement net. " +
      "Aucun numéro, aucune flèche, aucune légende dans l'image. Rendu photographique.",
    vars: [
      VAR_PRODUIT,
      { key: "geste", label: "Geste montré", defaut: "la première étape d'utilisation du produit" },
      { key: "lieu", label: "Lieu", defaut: "un intérieur clair" },
    ],
    consigne:
      "Image pédagogique : une seule étape par image, geste évident, rien d'autre dans le cadre qui puisse distraire.",
    amorce: "Étape à représenter :",
    contexte: "l'étape la plus simple et la plus rassurante de l'utilisation",
    formatsConseilles: ["meta-feed-11", "tiktok-916"],
  },
  {
    id: "echelle",
    label: "Taille réelle",
    categorie: "Conviction",
    desc: "Le produit posé dans un contexte connu, pour donner son échelle.",
    presetId: "situation",
    consigne:
      "Cette image doit répondre à « ça fait quelle taille en vrai » : un repère d'échelle familier doit être visible à côté du produit.",
    amorce: "Repère d'échelle à faire apparaître :",
    contexte: "un objet du quotidien dont tout le monde connaît la taille, posé à côté du produit",
    formatsConseilles: ["meta-feed-45", "shop-mobile-45"],
  },
  {
    id: "variantes",
    label: "Variantes / coloris",
    categorie: "Désir",
    desc: "Toute la gamme d'un coup d'œil. Fait passer du « si » au « lequel ».",
    presetId: "gamme",
    consigne:
      "Le lecteur doit passer de « est-ce que j'en veux » à « lequel je prends » : les variantes sont alignées, comparables, à égalité de traitement.",
    amorce: "Variantes à présenter :",
    contexte: "les déclinaisons réellement disponibles à la vente",
    formatsConseilles: ["meta-feed-11", "shop-hero"],
  },
  {
    id: "coffret",
    label: "Coffret / contenu de la boîte",
    categorie: "Conclusion",
    desc: "Tout ce que l'acheteur reçoit, étalé. Augmente la valeur perçue.",
    presetId: "flatlay",
    valeurs: { objets: "tous les éléments livrés avec le produit, emballage compris" },
    consigne:
      "Image de valeur perçue : tout ce qui est reçu est visible d'un coup, rien ne dépasse du cadre, rien ne se chevauche.",
    amorce: "Contenu livré :",
    contexte: "l'ensemble des éléments contenus dans le colis",
    formatsConseilles: ["meta-feed-11", "shop-mobile-45"],
  },
  {
    id: "cta",
    label: "Appel à l'action",
    categorie: "Conclusion",
    desc: "Dernière slide : produit décalé, grande zone vide pour le bouton et l'offre.",
    presetId: "aplat-texte",
    valeurs: { zoneTexte: "les deux tiers droits" },
    consigne:
      "Dernière image du carrousel : composition calme et dégagée, le produit occupe peu de place, l'essentiel du cadre reste disponible pour l'offre ajoutée ensuite.",
    amorce: "Ambiance de clôture souhaitée :",
    contexte: "une image simple et engageante qui donne envie de passer commande",
    formatsConseilles: ["meta-feed-45", "meta-feed-11"],
  },
];

export const ROLE_CATEGORIES = ["Ouverture", "Désir", "Conviction", "Preuve", "Conclusion"];

export function getRole(id) {
  return SLIDE_ROLES.find((r) => r.id === id) || null;
}

// Rôles groupés par étape du parcours d'achat — pour un menu « ajouter une slide ».
export function roleGroups() {
  return ROLE_CATEGORIES.map((categorie) => ({
    categorie,
    roles: SLIDE_ROLES.filter((r) => r.categorie === categorie),
  })).filter((g) => g.roles.length);
}

/* ==========================================================================
   2. MODÈLES DE CARROUSEL
   Le premier est la structure classique d'un carrousel e-commerce. Ce n'est
   qu'un point de départ : tout est ajoutable, retirable et déplaçable.
   ========================================================================== */

export const CAROUSEL_TEMPLATES = [
  {
    id: "classique",
    label: "Carrousel classique",
    desc: "La structure complète : on accroche, on lève les freins, on prouve, on rassure.",
    roleIds: ["accroche", "objection", "avant-apres", "usage", "preuve", "garantie", "temoignages"],
  },
  {
    id: "express",
    label: "Court (4 slides)",
    desc: "Pour un test rapide en acquisition : le strict nécessaire pour convaincre.",
    roleIds: ["accroche", "avant-apres", "usage", "garantie"],
  },
  {
    id: "technique",
    label: "Produit technique",
    desc: "Quand l'achat se décide sur la matière, la comparaison et la simplicité d'usage.",
    roleIds: ["accroche", "detail-matiere", "preuve", "comparatif", "mode-emploi", "garantie"],
  },
  {
    id: "fiche-produit",
    label: "Galerie de fiche produit",
    desc: "La série d'images d'une page produit : montrer, mesurer, détailler, livrer.",
    roleIds: ["accroche", "usage", "echelle", "detail-matiere", "variantes", "coffret"],
  },
];

export function getCarouselTemplate(id) {
  return CAROUSEL_TEMPLATES.find((t) => t.id === id) || null;
}

/* ==========================================================================
   3. STRUCTURE DU CARROUSEL
   Objet sérialisable tel quel (localStorage, Supabase) : que des types
   simples, aucune référence vers les objets de rôle ou de format.
   ========================================================================== */

let compteur = 0;
// Suffixe aléatoire pour qu'un carrousel rechargé depuis le stockage ne
// collisionne pas avec les slides créées ensuite (le compteur repart de 0).
const SEL = Math.random().toString(36).slice(2, 6);
const nouvelId = (prefixe) => `${prefixe}-${SEL}${(compteur += 1).toString(36)}`;

/**
 * Crée une slide détachée (non rattachée à un carrousel).
 * @param {string} roleId
 * @param {object} [patch]  contexte, values, formatId, ambianceId, extra…
 */
export function createSlide(roleId, patch = {}) {
  const role = getRole(roleId);
  return {
    id: nouvelId("slide"),
    roleId: role ? role.id : roleId,
    // Le contexte par défaut vient du rôle : un carrousel neuf produit déjà
    // des prompts complets, l'utilisateur n'a qu'à préciser.
    contexte: role?.contexte || "",
    values: {},
    formatId: null, // hérite du carrousel
    ambianceId: null, // hérite du carrousel
    extra: "",
    ...patch,
  };
}

/**
 * Crée un carrousel à partir d'un modèle de structure.
 * @param {string} [templateId="classique"]
 * @param {object} [opts] produit, titre, formatId, ambianceId, extra, coherence
 */
export function createCarousel(templateId = "classique", opts = {}) {
  const modele = getCarouselTemplate(templateId);
  const { roleIds, ...reste } = opts;
  return {
    id: nouvelId("carrousel"),
    titre: modele?.label || "Carrousel",
    templateId: modele?.id || null,
    produit: "",
    formatId: "meta-feed-45",
    ambianceId: null,
    extra: "",
    // Un carrousel se lit comme une série : sans consigne d'unité, chaque
    // image sort avec sa propre lumière et l'ensemble paraît bricolé.
    coherence: true,
    // Direction artistique, facultative : { policeId, paletteId, extra }
    da: {},
    // Gabarit de style appris d'une image via Gemini, réutilisable d'un produit
    // à l'autre. Vide tant que l'utilisateur n'en a pas fait analyser une.
    styleGuide: "",
    slides: (roleIds || modele?.roleIds || []).map((id) => createSlide(id)),
    ...reste,
  };
}

// Le modèle par défaut : la structure classique en 7 slides.
export function defaultCarousel(opts = {}) {
  return createCarousel("classique", opts);
}

// Carrousel vide — l'utilisateur compose sa propre suite.
export function emptyCarousel(opts = {}) {
  return createCarousel(null, { titre: "Carrousel", ...opts, roleIds: [] });
}

/* ==========================================================================
   4. MANIPULATION DES SLIDES
   Toutes ces fonctions renvoient un NOUVEAU carrousel : on peut les passer
   telles quelles à setState, et l'historique undo/redo est gratuit.
   ========================================================================== */

const avecSlides = (carousel, slides) => ({ ...carousel, slides });

const indexDe = (carousel, slideId) => carousel.slides.findIndex((s) => s.id === slideId);

/** Ajoute une slide. `index` omis → à la fin. */
export function addSlide(carousel, roleId, index = null, patch = {}) {
  const slide = createSlide(roleId, patch);
  const slides = [...carousel.slides];
  const at = index == null ? slides.length : Math.max(0, Math.min(index, slides.length));
  slides.splice(at, 0, slide);
  return avecSlides(carousel, slides);
}

export function removeSlide(carousel, slideId) {
  return avecSlides(
    carousel,
    carousel.slides.filter((s) => s.id !== slideId)
  );
}

/** Duplique une slide juste après l'originale (variantes d'un même argument). */
export function duplicateSlide(carousel, slideId) {
  const i = indexDe(carousel, slideId);
  if (i < 0) return carousel;
  const copie = { ...carousel.slides[i], id: nouvelId("slide"), values: { ...carousel.slides[i].values } };
  const slides = [...carousel.slides];
  slides.splice(i + 1, 0, copie);
  return avecSlides(carousel, slides);
}

/** Déplace une slide à une position absolue (glisser-déposer). */
export function moveSlide(carousel, slideId, toIndex) {
  const from = indexDe(carousel, slideId);
  if (from < 0) return carousel;
  const slides = [...carousel.slides];
  const [slide] = slides.splice(from, 1);
  const to = Math.max(0, Math.min(toIndex, slides.length));
  slides.splice(to, 0, slide);
  return avecSlides(carousel, slides);
}

/** Déplace d'un cran (boutons ↑ / ↓). `delta` = -1 ou +1. */
export function moveSlideBy(carousel, slideId, delta) {
  const from = indexDe(carousel, slideId);
  if (from < 0) return carousel;
  return moveSlide(carousel, slideId, from + delta);
}

/** Modifie une slide (n'importe quel champ). */
export function updateSlide(carousel, slideId, patch) {
  return avecSlides(
    carousel,
    carousel.slides.map((s) => (s.id === slideId ? { ...s, ...patch } : s))
  );
}

/**
 * Change le rôle d'une slide. Le contexte saisi à la main est conservé ; s'il
 * était resté au défaut du rôle précédent, il bascule sur celui du nouveau
 * rôle (sinon l'utilisateur se retrouve avec une consigne hors sujet).
 */
export function setSlideRole(carousel, slideId, roleId) {
  const slide = carousel.slides.find((s) => s.id === slideId);
  if (!slide) return carousel;
  const ancien = getRole(slide.roleId);
  const nouveau = getRole(roleId);
  const contexteAuto = !slide.contexte || slide.contexte === ancien?.contexte;
  return updateSlide(carousel, slideId, {
    roleId,
    contexte: contexteAuto ? nouveau?.contexte || "" : slide.contexte,
    // Les variables dépendent du gabarit : les garder produirait des clés mortes.
    values: {},
  });
}

export function setSlideContext(carousel, slideId, contexte) {
  return updateSlide(carousel, slideId, { contexte });
}

/** Modifie une variable de gabarit d'une slide (fond, cadrage, avant/après…). */
export function setSlideValue(carousel, slideId, key, value) {
  const slide = carousel.slides.find((s) => s.id === slideId);
  if (!slide) return carousel;
  return updateSlide(carousel, slideId, { values: { ...slide.values, [key]: value } });
}

/** Champs de niveau carrousel (produit, titre, formatId, ambianceId, extra…). */
export function updateCarousel(carousel, patch) {
  return { ...carousel, ...patch };
}

/** Remplace la suite de slides par une structure prête à l'emploi. */
export function applyTemplate(carousel, templateId) {
  const modele = getCarouselTemplate(templateId);
  if (!modele) return carousel;
  return {
    ...carousel,
    templateId: modele.id,
    slides: modele.roleIds.map((id) => createSlide(id)),
  };
}

/* ==========================================================================
   5. CONSTRUCTION DES PROMPTS
   Tout passe par buildPrompt() de lib/ecom.js : les règles de fidélité
   produit (« reproduire à l'identique », « aucun texte inventé ») et les
   zones sûres viennent de là, jamais d'une formulation concurrente écrite ici.
   ========================================================================== */

// Un rôle est présenté à ecom comme un préréglage : soit le vrai préréglage
// ecom, soit un objet de même forme construit à partir du gabarit maison.
function presetDuRole(role) {
  if (!role) return null;
  if (role.presetId) return getPreset(role.presetId);
  return {
    id: role.id,
    label: role.label,
    categorie: "Carrousel",
    desc: role.desc,
    refs: "requis",
    vars: role.vars || [VAR_PRODUIT],
    template: role.template || "",
  };
}

// Consigne d'unité de série : sans elle, sept générations indépendantes
// donnent sept lumières différentes et le carrousel ne se lit plus comme un tout.
const CONSIGNE_SERIE =
  "Cette image appartient à une série publiée d'un seul tenant : même lumière, même palette, même style photographique et même traitement de fond que les autres images du carrousel.";

/** Valeurs de variables effectives d'une slide (défauts + rôle + saisie). */
export function slideValues(carousel, slide) {
  const role = getRole(slide.roleId);
  const preset = presetDuRole(role);
  const produit = (carousel.produit || "").trim();
  return {
    ...defaultValues(preset),
    ...(role?.valeurs || {}),
    ...(produit ? { produit } : {}),
    ...(slide.values || {}),
  };
}

// Format / ambiance : la slide surcharge le carrousel, le carrousel fait foi sinon.
const formatDeSlide = (carousel, slide) => getFormat(slide.formatId || carousel.formatId);
const ambianceDeSlide = (carousel, slide) => getAmbiance(slide.ambianceId || carousel.ambianceId);

/**
 * Prompt final d'une slide.
 * @param {object} carousel
 * @param {object|string} slide  objet slide ou son id
 * @param {object} [opts] { extra } consignes ajoutées ponctuellement
 */
/* ---------------------------------------------------------------------------
   Direction artistique — facultative
   ---------------------------------------------------------------------------
   Deux réglages qui s'appliquent à TOUTES les slides d'un carrousel, pour que
   la série tienne ensemble. Facultatifs par choix : un carrousel sans DA sort
   déjà cohérent grâce à CONSIGNE_SERIE.

   Sur la typographie : on décrit un STYLE, jamais une police précise. Les
   modèles d'image ne savent pas rendre une fonte donnée et écorchent le texte
   français. Dire « une police qui ressemble à ça » oriente le rendu ; exiger
   « Helvetica Neue Bold » produit des lettres approximatives. Pour du texte
   exact, mieux vaut générer une zone vide et l'incruster après coup.
--------------------------------------------------------------------------- */

export const DA_POLICES = [
  { id: "sans-neutre", label: "Sans-serif neutre",
    desc: "Moderne et discrète, façon marque tech",
    consigne: "Si du texte apparaît, il doit évoquer une linéale géométrique neutre, graisse moyenne, très lisible." },
  { id: "serif-editorial", label: "Serif éditoriale",
    desc: "Élégante, façon magazine ou luxe",
    consigne: "Si du texte apparaît, il doit évoquer une serif éditoriale à empattements fins, contrastée, façon magazine haut de gamme." },
  { id: "grotesque-gras", label: "Grotesque massive",
    desc: "Impact fort, façon affiche",
    consigne: "Si du texte apparaît, il doit évoquer une grotesque très grasse et compacte, traitée en bloc, façon affiche." },
  { id: "manuscrit", label: "Manuscrite",
    desc: "Chaleureuse, artisanale",
    consigne: "Si du texte apparaît, il doit évoquer une écriture manuscrite souple et régulière, sans excès de fantaisie." },
];

export const DA_PALETTES = [
  { id: "neutre-clair", label: "Neutres clairs", couleurs: ["#F5F3EF", "#DED8CE", "#8A8178"],
    consigne: "Palette de neutres clairs : blanc cassé, sable, taupe. Aucune couleur saturée." },
  { id: "sombre-contraste", label: "Sombre contrasté", couleurs: ["#111111", "#2A2A2A", "#E8E4DC"],
    consigne: "Palette sombre et contrastée : noirs profonds, gris charbon, un blanc cassé en respiration." },
  { id: "terreux", label: "Terreux chaleureux", couleurs: ["#B5651D", "#E3C4A8", "#5C4033"],
    consigne: "Palette terreuse et chaleureuse : terracotta, sable rosé, brun foncé. Lumière dorée." },
  { id: "pastel-frais", label: "Pastels frais", couleurs: ["#DCEAF2", "#F2E3DC", "#A8C4D4"],
    consigne: "Palette pastel fraîche : bleu poudré, rosé pâle, gris bleuté. Lumière douce et diffuse." },
  { id: "vif-pop", label: "Vif et pop", couleurs: ["#FF3B30", "#FFCC00", "#0A84FF"],
    consigne: "Palette vive et saturée : rouge franc, jaune, bleu électrique. Contrastes assumés." },
];

export function getPolice(id) {
  return DA_POLICES.find((p) => p.id === id) || null;
}

export function getPalette(id) {
  return DA_PALETTES.find((p) => p.id === id) || null;
}

/** Règle la DA. `{ policeId: null }` retire le réglage. */
export function setDA(carousel, patch) {
  return { ...carousel, da: { ...(carousel.da || {}), ...patch } };
}

/**
 * Gabarit de style appris par Gemini à partir d'une image de référence.
 * C'est le « prompt système » réutilisable : il ne décrit pas l'image montrée
 * mais la manière de la refaire, et resservira pour tous les produits suivants.
 */
export function setStyleGuide(carousel, texte) {
  return { ...carousel, styleGuide: String(texte || "").trim() };
}

/** Consignes de DA à injecter dans chaque prompt. Vide si aucune DA réglée. */
export function daConsigne(carousel) {
  const da = carousel?.da || {};
  return [
    carousel?.styleGuide || "",
    getPalette(da.paletteId)?.consigne || "",
    getPolice(da.policeId)?.consigne || "",
    (da.extra || "").trim(),
  ]
    .filter(Boolean)
    .join(" ");
}

export function buildSlidePrompt(carousel, slide, opts = {}) {
  const s = typeof slide === "string" ? carousel.slides.find((x) => x.id === slide) : slide;
  const role = getRole(s?.roleId);
  const preset = presetDuRole(role);
  if (!s || !preset) return "";

  const contexte = (s.contexte || "").trim();
  const extra = [
    role.consigne,
    contexte ? `${role.amorce} ${contexte}.` : "",
    carousel.coherence !== false && carousel.slides.length > 1 ? CONSIGNE_SERIE : "",
    daConsigne(carousel),
    (carousel.extra || "").trim(),
    (s.extra || "").trim(),
    (opts.extra || "").trim(),
  ]
    .filter(Boolean)
    .join(" ");

  return buildPrompt(preset, slideValues(carousel, s), {
    format: formatDeSlide(carousel, s),
    ambiance: ambianceDeSlide(carousel, s),
    extra,
  });
}

/**
 * Job d'une slide — même forme que les jobs de lib/ecom.js, plus la position
 * dans le carrousel (l'ordre est l'information la plus importante ici).
 */
export function buildSlideJob(carousel, slide, { model = null, index = null, extra = "" } = {}) {
  const s = typeof slide === "string" ? carousel.slides.find((x) => x.id === slide) : slide;
  const role = getRole(s?.roleId);
  if (!s || !role) return null;

  const format = formatDeSlide(carousel, s);
  const ambiance = ambianceDeSlide(carousel, s);
  const position = (index == null ? indexDe(carousel, s.id) : index) + 1;
  const ratio = model && format ? resolveAspectRatio(model, format) : format?.aspectRatio || "1:1";

  return {
    id: `${carousel.id}--${s.id}`,
    label: `${position}. ${role.label}`,
    carouselId: carousel.id,
    slideId: s.id,
    roleId: role.id,
    position,
    total: carousel.slides.length,
    presetId: role.presetId || null,
    formatId: format?.id || null,
    format,
    ambianceId: ambiance?.id || null,
    prompt: buildSlidePrompt(carousel, s, { extra }),
    ratio,
    aspectRatio: ratio,
    exact: !!format && ratio === format.aspectRatio,
  };
}

/** Tous les jobs du carrousel, dans l'ordre des slides. */
export function buildCarouselJobs(carousel, { model = null, extra = "" } = {}) {
  if (!carousel?.slides?.length) return [];
  return carousel.slides
    .map((s, i) => buildSlideJob(carousel, s, { model, index: i, extra }))
    .filter(Boolean);
}

/**
 * Options de génération d'un job, prêtes pour buildRequest(model, opts).
 * Les `refs` sont les vraies photos du produit (URLs déjà uploadées) : sans
 * elles, la consigne « reproduire à l'identique » n'a rien à copier.
 */
export function slideRequestOptions(job, options = {}) {
  return toRequestOptions(job, options);
}

/* ==========================================================================
   6. COÛT ET CONTRÔLES
   ========================================================================== */

/**
 * Coût estimé du carrousel entier, en crédits kie.ai.
 * @returns {number} nombre de slides × coût unitaire du modèle
 */
export function estimateCarouselCost(carousel, model, opts = {}) {
  const n = carousel?.slides?.length || 0;
  if (!n || !model) return 0;
  return n * estimateCost(model, { resolution: opts.resolution, ...opts });
}

/**
 * Avertissements avant de lancer — de quoi afficher un bandeau plutôt que de
 * brûler des crédits sur un carrousel incomplet.
 * @returns {Array<{niveau:"erreur"|"alerte", message:string, slideId?:string}>}
 */
export function carouselIssues(carousel, { model = null, refs = [] } = {}) {
  const issues = [];
  if (!carousel?.slides?.length) {
    issues.push({ niveau: "erreur", message: "Le carrousel ne contient aucune slide." });
    return issues;
  }
  if (!(carousel.produit || "").trim()) {
    issues.push({
      niveau: "alerte",
      message: "Aucun produit décrit : les prompts parleront d'un « produit » générique.",
    });
  }
  if (!refs.filter(Boolean).length) {
    issues.push({
      niveau: "alerte",
      message: "Aucune photo de référence : le modèle inventera le produit au lieu de le reproduire.",
    });
  }
  for (const [i, s] of carousel.slides.entries()) {
    const role = getRole(s.roleId);
    if (!role) {
      issues.push({ niveau: "erreur", slideId: s.id, message: `Slide ${i + 1} : rôle inconnu (${s.roleId}).` });
      continue;
    }
    if (!(s.contexte || "").trim()) {
      issues.push({
        niveau: "alerte",
        slideId: s.id,
        message: `Slide ${i + 1} (${role.label}) : contexte vide, l'image sera générique.`,
      });
    }
    const format = formatDeSlide(carousel, s);
    if (model && format && resolveAspectRatio(model, format) !== format.aspectRatio) {
      issues.push({
        niveau: "alerte",
        slideId: s.id,
        message: `Slide ${i + 1} : ${format.label} n'est pas supporté par ce modèle, l'image devra être recadrée.`,
      });
    }
  }
  return issues;
}
