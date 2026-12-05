import { KIE_IMAGE_MODELS as IMAGE_MODELS, VIDEO_MODELS, SPEECH_MODELS, MUSIC_MODELS } from "../../../lib/models";

// Icônes minimales, style cohérent avec le reste de l'app (trait, pas de
// remplissage) — une couleur distincte par type de nœud, à la n8n, pour
// repérer d'un coup d'œil la nature de chaque bloc sur le canvas.
function IconSource() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M4 7h16M4 12h16M4 17h10" />
    </svg>
  );
}
function IconImage() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="8.5" cy="9.5" r="1.5" />
      <path d="m21 15-5-5-9 9" />
    </svg>
  );
}
function IconVideo() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2.5" y="6" width="14" height="12" rx="2" />
      <path d="m21.5 8-5 3 5 3z" />
    </svg>
  );
}
function IconSpeech() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  );
}
function IconMusic() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 18V5l11-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="17" cy="16" r="3" />
    </svg>
  );
}
function IconOutput() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
    </svg>
  );
}
function IconReference() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="7" width="18" height="14" rx="2" />
      <circle cx="8.5" cy="13" r="1.5" />
      <path d="m21 18-5-4-4 3-3-2-3 2" />
      <path d="M9 3h6M12 1v5" />
    </svg>
  );
}
function IconCondition() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 3v6l-4 4v5M8 9l4 4v5" />
      <circle cx="8" cy="3" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="4" cy="18" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="12" cy="18" r="1.6" fill="currentColor" stroke="none" />
    </svg>
  );
}
function IconNote() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 4h13l3 3v13H4z" />
      <path d="M17 4v3h3" />
      <path d="M8 11h8M8 15h5" />
    </svg>
  );
}
function IconLoop() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 2.1l4 4-4 4" />
      <path d="M3 12.1v-2a4 4 0 0 1 4-4h14" />
      <path d="M7 21.9l-4-4 4-4" />
      <path d="M21 11.9v2a4 4 0 0 1-4 4H3" />
    </svg>
  );
}
function IconMerge() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 3v6a4 4 0 0 0 4 4h4M6 3v10M18 9V3" />
      <circle cx="6" cy="18" r="2" />
      <circle cx="18" cy="18" r="2" />
      <path d="M6 16v-1a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v1" />
    </svg>
  );
}

export const KIND_META = {
  source: { label: "Entrée", color: "#4dabf7", Icon: IconSource, hasTarget: false, hasSource: true },
  reference: { label: "Image réf.", color: "#38bdf8", Icon: IconReference, hasTarget: false, hasSource: true },
  condition: { label: "Condition", color: "#fb923c", Icon: IconCondition, hasTarget: true, hasSource: true },
  loop: { label: "Boucle", color: "#22d3ee", Icon: IconLoop, hasTarget: true, hasSource: true },
  merge: { label: "Fusion", color: "#c084fc", Icon: IconMerge, hasTarget: true, hasSource: true },
  image: { label: "Image", color: "#a78bfa", Icon: IconImage, hasTarget: true, hasSource: true, catalog: IMAGE_MODELS },
  video: { label: "Vidéo", color: "#f472b6", Icon: IconVideo, hasTarget: true, hasSource: true, catalog: VIDEO_MODELS },
  speech: { label: "Voix", color: "#fbbf24", Icon: IconSpeech, hasTarget: false, hasSource: true, catalog: SPEECH_MODELS },
  music: { label: "Musique", color: "#34d399", Icon: IconMusic, hasTarget: false, hasSource: true, catalog: MUSIC_MODELS },
  output: { label: "Sortie", color: "#d3f948", Icon: IconOutput, hasTarget: true, hasSource: false },
  note: { label: "Note", color: "#facc15", Icon: IconNote, hasTarget: false, hasSource: false },
};

// Poignées nommées pour les nœuds qui en ont plusieurs du même type — les
// autres nœuds utilisent la poignée par défaut (pas d'id), donc pas listés
// ici. Condition a deux SORTIES (une par branche), Fusion a deux ENTRÉES
// (les deux images à combiner).
export const NAMED_HANDLES = {
  condition: { source: [{ id: "then", label: "Si vrai" }, { id: "else", label: "Sinon" }] },
  merge: { target: [{ id: "a", label: "A" }, { id: "b", label: "B" }] },
};

// Un nœud Voix/Musique produit de l'audio : rien en aval ne sait le
// consommer (catalogue sans maxRefs média, voir lib/models.js), donc son
// seul prolongement valide est Sortie. Image/Vidéo peuvent se chaîner entre
// eux (i2i/i2v) ou aussi finir en Sortie. Entrée peut nourrir n'importe quel
// premier maillon. Une image de référence ne nourrit que ce qui sait
// consommer une image (image/vidéo/fusion). Condition ne transforme rien :
// elle relaie simplement ce qu'elle reçoit sur l'une des deux branches, donc
// les mêmes destinations que sa propre source seraient valides en toute
// rigueur — on la traite comme Entrée (le cas le plus permissif) pour rester
// simple, l'exécution future affinera si besoin. Fusion produit une image,
// donc les mêmes suites qu'Image/Vidéo. Sert à la fois au bouton « + »
// rapide et à la validation des connexions tracées à la main
// (isValidConnection).
export function validNextKinds(fromKind) {
  if (fromKind === "source" || fromKind === "condition" || fromKind === "loop") {
    return ["image", "video", "speech", "music", "merge", "output", "loop"];
  }
  if (fromKind === "reference") return ["image", "video", "merge"];
  if (fromKind === "image" || fromKind === "video" || fromKind === "merge") {
    return ["image", "video", "merge", "output"];
  }
  return ["output"];
}
