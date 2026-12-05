"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Reorder } from "framer-motion";
import VendorLogo from "./components/VendorLogo";
import { PillMenu, PopOption } from "./components/PillMenu";
import WorkflowCanvas from "./components/WorkflowCanvas";
import {
  IMAGE_MODELS,
  VIDEO_MODELS,
  SPEECH_MODELS,
  MUSIC_MODELS,
  MUSIC_LANGUAGES,
  SPEECH_LANGUAGES,
  MODE_LABELS,
  costKey,
  estimateCost,
  buildRequest,
  TRANSFORMS,
  findTransform,
} from "../lib/models";
import { supabase, isSupabaseConfigured } from "../lib/supabase";
import {
  signPaths,
  displayUrls,
  displayRefs,
  collectPaths,
  clearSignedCache,
  removeStored,
} from "../lib/media";
import {
  PROMPT_PRESETS,
  defaultValues,
  buildPrompt,
  resolveAspectRatio,
} from "../lib/ecom";
import {
  fullSync,
  pushSettings,
  pushGenerations,
  deleteGeneration,
  deleteGenerations,
  pushLibrary,
  deleteLibraryItem,
  pushFolders,
  deleteFolderCloud,
  pushAssetMetaOne,
  pushWorkflows,
  deleteWorkflowCloud,
} from "../lib/sync";

// Les clés ci-dessous gardent volontairement l'ancien nom « img-studio » :
// elles identifient les données déjà enregistrées dans le navigateur des
// utilisateurs. Les renommer lors du passage à « Planche » aurait rendu
// orphelins leur historique, leur clé API et leurs dossiers.
const STORAGE_KEY = "img-studio-history-v1";
// Crans du sélecteur de densité de grille : nombre de colonnes par ligne.
// Ordre inversé volontairement — extrémité gauche du slider = images
// petites/nombreuses (7 colonnes), extrémité droite = images grandes/peu
// nombreuses (3 colonnes), comme "réduire ↔ agrandir".
const COLUMN_STEPS = [7, 6, 5, 4, 3];
const API_KEY_STORAGE = "img-studio-api-key";
// Propre à CHAQUE compte kie.ai (voir supabase-schema.sql) : sans ça, la
// vérification des webhooks de Workflows aurait utilisé une seule clé
// partagée par tous les comptes Planche.
const WEBHOOK_KEY_STORAGE = "img-studio-webhook-hmac-key";
const GRSAI_KEY_STORAGE = "img-studio-grsai-key";
const CONCEPTS_STORAGE = "img-studio-concepts-v1";
const STATIC_PRODUCTS_STORAGE = "img-studio-static-products-v1";

// Angles marketing tournés en boucle pour varier chaque static généré
// Angles de mise en page, volontairement VISUELS.
//
// Les précédents faisaient fabriquer de la preuve sociale par le modèle :
// « témoignage client authentique », « preuve sociale avec avis 5 étoiles »,
// « statistique choc », « avant / après ». Un modèle d'image n'a aucun client
// ni aucune donnée : il invente des avis, des notes et des chiffres, qui
// partent ensuite en publicité. C'est de la publicité trompeuse, et le risque
// juridique est réel pour celui qui diffuse.
//
// Les vrais témoignages et chiffres restent parfaitement utilisables : on
// génère la mise en page avec un emplacement libre, et le texte authentique
// s'y pose ensuite — c'est aussi la seule façon fiable d'obtenir un texte sans
// faute, les modèles écorchant l'orthographe.
const STATIC_ANGLES = [
  "produit mis en avant, cadrage serré",
  "produit en situation d'usage",
  "composition avec emplacement libre pour un titre",
  "détail de matière ou de texture",
  "mise à plat ordonnée du produit et de ses éléments",
  "produit sur fond coloré graphique",
  "plan large avec beaucoup d'air autour du produit",
  "gros plan sur un geste d'utilisation",
  "produit et son emballage côte à côte",
  "ambiance lumineuse marquée (contre-jour, ombres portées)",
];

// Compresse une image en dataURL (max 900px, JPEG) pour la bibliothèque
function fileToDataUrl(file, maxSize = 900) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = reject;
    img.src = url;
  });
}

function dataUrlToBlob(dataUrl) {
  const [head, body] = dataUrl.split(",");
  const mime = head.match(/:(.*?);/)[1];
  const bin = atob(body);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}
const CREDITS_MAX_STORAGE = "img-studio-credits-max";
// v3 : catalogue élargi + format de clé unifié (résolution|mode|durée|audio)
// — on repart proprement pour éviter les coûts appris sous une mauvaise clé
const LEARNED_COSTS_STORAGE = "img-studio-learned-costs-v3";
// Ordre personnalisé des modèles par section (bouton « Trier »), synchronisé
// sur le compte — voir applyModelOrder ci-dessous.
const MODEL_ORDER_STORAGE = "img-studio-model-order-v1";
// Préférence locale (par appareil) : convertir les images en WebP au download
const WEBP_STORAGE = "img-studio-download-webp";
// Dossiers + favoris. Stocké à part de l'historique pour ne pas toucher au
// schéma Supabase : { folders: [{id,name,createdAt}], meta: {itemId: {folders:[], fav:bool}} }
const FOLDERS_STORAGE = "img-studio-folders-v1";
// Workflows sauvegardés (graphe {nodes, edges} au format React Flow) — voir
// app/components/WorkflowCanvas.js. Tableau simple, pas de meta associée.
const WORKFLOWS_STORAGE = "img-studio-workflows-v1";
// sessionStorage, pas localStorage : le verrou doit retomber à la fermeture
// du navigateur.
const BULK_UNLOCK_KEY = "planche-bulk-unlock";
const WORKFLOWS_UNLOCK_KEY = "planche-workflows-unlock";

function loadFolderData() {
  if (typeof window === "undefined") return { folders: [], meta: {} };
  const raw = localStorage.getItem(FOLDERS_STORAGE);
  if (!raw) return { folders: [], meta: {} };
  try {
    const d = JSON.parse(raw);
    return { folders: d.folders || [], meta: d.meta || {} };
  } catch {
    // Même piège que pour l'historique : sans mise de côté, les dossiers et
    // leur classement seraient réécrits à vide au prochain rendu.
    stashCorrupted(FOLDERS_STORAGE, raw);
    return { folders: [], meta: {} };
  }
}

// Regroupe les items par jour, du plus récent au plus ancien
function groupByDay(items) {
  const groups = new Map();
  for (const it of items) {
    const d = new Date(it.createdAt || Date.now());
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        label: d.toLocaleDateString("fr-FR", {
          weekday: "long",
          day: "numeric",
          month: "long",
          year: "numeric",
        }),
        items: [],
      });
    }
    groups.get(key).items.push(it);
  }
  return [...groups.values()];
}

// Vignette WebP compacte (128px) conservée dans l'historique. Les fichiers
// uploadés sur kie.ai sont supprimés après 3 jours : sans copie locale, les
// références d'une ancienne génération s'affichent cassées.
async function makeThumb(file, max = 128) {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    return canvas.toDataURL("image/webp", 0.7);
  } catch {
    return null;
  }
}

// Ré-encode une image en WebP dans le navigateur (pas de dépendance serveur).
// Renvoie null si le navigateur n'a pas d'encodeur WebP → on garde l'original.
// Plafond de décodage partagé. Une photo d'iPhone récent fait 8064x6048, soit
// ~195 Mo une fois décodée par le canvas ; quelques-unes suffisent à faire
// tomber l'onglet. Au niveau module car DEUX appelants s'en servent :
// `blobToWebp` (téléchargements) et l'encodeur du convertisseur.
const MAX_PIXELS = 24e6; // ~24 Mpx, soit 6000x4000

async function blobToWebp(blob, quality = 0.92) {
  try {
    const bitmap = await createImageBitmap(blob);
    const ratio = Math.min(1, Math.sqrt(MAX_PIXELS / (bitmap.width * bitmap.height)));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * ratio);
    canvas.height = Math.round(bitmap.height * ratio);
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    const out = await new Promise((resolve) =>
      canvas.toBlob(resolve, "image/webp", quality)
    );
    // Les navigateurs sans encodeur WebP renvoient null ou retombent en PNG
    return out && out.type === "image/webp" ? out : null;
  } catch {
    return null;
  }
}
// Plafond UI ; la vraie limite dépend du modèle (model.maxRefs)
const MAX_IMG_REFS = 16;
// Au-delà de ce montant, on demande une confirmation explicite. En dessous,
// aucune friction : l'immense majorité des générations coûte quelques crédits.
const SEUIL_CONFIRMATION = 300;

// Le coût voix est proportionnel au nombre de caractères (voir SPEECH_MODELS
// dans lib/models.js), donc presque toujours fractionnaire. Un chiffre après
// la virgule rendait le calcul plus lisible mais encombrait le bouton pour
// un usage courant — un entier arrondi au plus proche suffit.
const formatCost = (n) => Math.round(n);

const POLL_INTERVAL = 4000;
// Onglet en arrière-plan : on garde un relevé, mais quatre fois moins souvent.
const POLL_INTERVAL_HIDDEN = 16000;
const CREDITS_INTERVAL = 60000;
const PENDING_STATES = ["waiting", "queuing", "generating"];

// Une lecture illisible ne doit JAMAIS se solder par une perte : renvoyer []
// suffisait à déclencher l'effet de persistance, qui réécrivait [] par-dessus
// et détruisait l'historique pour de bon. Un JSON tronqué — quota atteint en
// pleine écriture, onglet fermé au mauvais moment — coûtait donc tout.
// On met désormais la valeur illisible de côté : la perte reste récupérable.
function stashCorrupted(key, raw) {
  try {
    localStorage.setItem(`${key}-corrompu-${Date.now()}`, raw);
  } catch {
    // Quota plein : on ne peut rien sauvegarder, mais on n'aggrave rien non plus.
  }
}

function loadHistory() {
  if (typeof window === "undefined") return [];
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    // Un objet là où on attend un tableau ferait échouer .slice() plus loin.
    if (!Array.isArray(parsed)) throw new Error("format inattendu");
    return parsed;
  } catch {
    stashCorrupted(STORAGE_KEY, raw);
    return [];
  }
}

function ratioClass(aspectRatio) {
  if (["16:9", "3:2", "4:3", "21:9", "2:1", "3:1", "5:4"].includes(aspectRatio)) return "wide";
  if (["9:16", "2:3", "3:4", "1:2", "1:3", "9:21", "4:5"].includes(aspectRatio)) return "tall";
  return "square";
}

// Le média est masqué tant qu'il n'est pas décodé, puis révélé en fondu : sinon
// il surgit d'un bloc au milieu de la carte déjà en place. On passe par une
// classe posée sur le nœud plutôt que par un état React — il y a une vignette
// par carte, et un setState par image chargée ferait re-rendre toute la grille.
// `onError` révèle aussi : un média cassé doit montrer son texte alternatif,
// pas rester invisible.
function reveal(e) {
  e.currentTarget.classList.add("is-loaded");
}

// Filet de sécurité : si le média était déjà en cache et s'est décodé avant que
// React n'accroche ses gestionnaires, l'évènement de chargement est passé et la
// vignette resterait à opacité 0. On teste donc l'état au montage du nœud.
// Le menu « … » d'une carte s'ouvre à gauche du bouton. Sur la première colonne
// de la grille, il sortait de l'écran et devenait inutilisable. On mesure à
// l'ouverture : la mesure force un calcul de mise en page, mais elle a lieu
// avant le premier rendu visuel, donc aucun saut n'est visible.
function placeCardMenu(node) {
  if (!node) return;
  node.classList.remove("m-menu-flip");
  node.style.marginTop = "";

  const r = node.getBoundingClientRect();
  // Débordement à gauche : on bascule le menu de l'autre côté du bouton.
  if (r.left < 8) node.classList.add("m-menu-flip");

  // Débordement en bas (cartes du bas de grille) : on remonte le menu juste
  // ce qu'il faut, plutôt que de le laisser sous la ligne de flottaison.
  const debord = r.bottom - (window.innerHeight - 8);
  if (debord > 0) node.style.marginTop = `-${Math.ceil(debord)}px`;
}

function revealRef(node) {
  if (!node) return;
  const done = node.tagName === "VIDEO" ? node.readyState >= 2 : node.complete;
  if (done) node.classList.add("is-loaded");
}

/* ---------- Accessibilité : outils partagés ---------- */


// L'utilisateur est-il en train de saisir du texte ? Sert à ne pas capturer
// les raccourcis à une touche pendant qu'il écrit un prompt.
function isTypingTarget(el) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Piège de focus d'une modale : tant qu'elle est ouverte, Tab tourne en boucle
// à l'intérieur, et à la fermeture le focus revient sur l'élément qui l'avait
// ouverte. Sans ça, chaque aller-retour dans la visionneuse renvoie le clavier
// en haut du document — insupportable quand on en ouvre cinquante par jour.
function useFocusTrap(ref, active) {
  useEffect(() => {
    if (!active || !ref.current) return;
    const root = ref.current;
    const opener = document.activeElement;
    const focusables = () =>
      [...root.querySelectorAll(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);

    // Focus initial dans la modale, sinon la première tabulation repart du
    // haut de la page, derrière l'overlay.
    (focusables()[0] || root).focus?.();

    const onKey = (e) => {
      if (e.key !== "Tab") return;
      const list = focusables();
      if (!list.length) return;
      const first = list[0];
      const last = list[list.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === root)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };

    root.addEventListener("keydown", onKey);
    return () => {
      root.removeEventListener("keydown", onKey);
      // `focus` est sans effet si l'élément a disparu du DOM entre-temps
      opener?.focus?.();
    };
  }, [ref, active]);
}

/* ---------- Icônes SVG ---------- */

function IconImagePlus() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="14" height="14" rx="3" />
      <circle cx="8" cy="8" r="1.6" fill="currentColor" stroke="none" />
      <path d="M3 14l4-4 5 5" />
      <path d="M19 15v6M16 18h6" />
    </svg>
  );
}

function IconRatio() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
      <rect x="4" y="5" width="16" height="14" rx="3" />
    </svg>
  );
}

function IconGrip() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="8" cy="6" r="1.7" />
      <circle cx="8" cy="12" r="1.7" />
      <circle cx="8" cy="18" r="1.7" />
      <circle cx="16" cy="6" r="1.7" />
      <circle cx="16" cy="12" r="1.7" />
      <circle cx="16" cy="18" r="1.7" />
    </svg>
  );
}

// Ordre choisi (identifiants présents dans `order`) en premier, puis le reste
// du catalogue dans son ordre d'origine — un modèle ajouté depuis à
// lib/models.js n'est donc jamais perdu, juste ajouté en fin de liste.
function applyModelOrder(catalog, order) {
  if (!order?.length) return catalog;
  const byId = new Map(catalog.map((m) => [m.id, m]));
  const ordered = order.map((id) => byId.get(id)).filter(Boolean);
  const seen = new Set(order);
  const rest = catalog.filter((m) => !seen.has(m.id));
  return [...ordered, ...rest];
}

function IconQuality() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M12 21s-7-4.6-9.3-9A5.4 5.4 0 0 1 12 6.6 5.4 5.4 0 0 1 21.3 12C19 16.4 12 21 12 21z" />
    </svg>
  );
}

function IconClock() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

function IconRecreate() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 12a9 9 0 1 1 2.6 6.3" />
      <path d="M3 21v-6h6" />
    </svg>
  );
}

function IconDownload() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3v12M7 10l5 5 5-5" />
      <path d="M4 19h16" />
    </svg>
  );
}

function IconCheck() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function IconLock() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

function IconChevronLeft() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m15 18-6-6 6-6" />
    </svg>
  );
}

function IconChevronRight() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m9 18 6-6-6-6" />
    </svg>
  );
}

function IconSound({ muted }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M11 5 6 9H3v6h3l5 4z" fill="currentColor" stroke="none" />
      {muted ? <path d="M16 9l6 6M22 9l-6 6" /> : <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" />}
    </svg>
  );
}

// Petit rectangle proportionnel au format (menu des ratios)
function RatioShape({ ratio }) {
  let w = 14, h = 14;
  if (ratio !== "auto") {
    const [a, b] = ratio.split(":").map(Number);
    if (a && b) {
      if (a >= b) { w = 16; h = Math.max(6, Math.round((16 * b) / a)); }
      else { h = 16; w = Math.max(6, Math.round((16 * a) / b)); }
    }
  }
  return (
    <span className="ratio-shape">
      <span style={{ width: w, height: h }} />
    </span>
  );
}

/* ---------- Anneau de crédits ---------- */

function CreditRing({ fraction }) {
  const r = 8;
  const c = 2 * Math.PI * r;
  const filled = Math.max(0, Math.min(1, fraction));
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="10" cy="10" r={r} fill="none" stroke="#2c2c36" strokeWidth="2.5" />
      <circle
        cx="10"
        cy="10"
        r={r}
        fill="none"
        stroke="var(--accent)"
        strokeWidth="2.5"
        strokeDasharray={`${c * filled} ${c}`}
        strokeLinecap="round"
        transform="rotate(-90 10 10)"
      />
    </svg>
  );
}

/* ---------- Icônes de la section Dossiers ---------- */

function AsIcon({ path, size = 16, fill = "none" }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={fill}
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {path}
    </svg>
  );
}

const IconSearch = () => (
  <AsIcon path={<><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>} />
);
const IconBox = () => (
  <AsIcon path={<><path d="M21 8v8a2 2 0 0 1-1 1.73l-7 4a2 2 0 0 1-2 0l-7-4A2 2 0 0 1 3 16V8a2 2 0 0 1 1-1.73l7-4a2 2 0 0 1 2 0l7 4A2 2 0 0 1 21 8z" /><path d="m3.3 7 8.7 5 8.7-5M12 22V12" /></>} />
);
const IconFolder = () => (
  <AsIcon path={<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />} />
);
const IconPicture = () => (
  <AsIcon path={<><rect x="3" y="4" width="18" height="16" rx="2.5" /><circle cx="8.5" cy="9.5" r="1.6" /><path d="m4 17 5-5 4.5 4.5L17 13l3 3" /></>} />
);
const IconFilm = () => (
  <AsIcon path={<><rect x="2.5" y="5" width="19" height="14" rx="2.5" /><path d="M2.5 9.5h19M2.5 14.5h19M7.5 5v14M16.5 5v14" /></>} />
);
const IconLayers = () => (
  <AsIcon path={<><path d="M12 3 3 7.5l9 4.5 9-4.5z" /><path d="m3 12.5 9 4.5 9-4.5M3 17l9 4.5 9-4.5" /></>} />
);
const IconPencil = () => (
  <AsIcon path={<><path d="m14.5 4.5 5 5L8 21H3v-5z" /><path d="m12.5 6.5 5 5" /></>} size={14} />
);
const IconExpand = () => (
  <AsIcon path={<><path d="M15 3h6v6M9 21H3v-6" /><path d="M21 3l-7.5 7.5M3 21l7.5-7.5" /></>} />
);
const IconScissors = () => (
  <AsIcon path={<><circle cx="6" cy="6" r="2.6" /><circle cx="6" cy="18" r="2.6" /><path d="M20 4 8.4 16.6M8.4 7.4 20 20" /></>} />
);
const IconEraser = () => (
  <AsIcon path={<><path d="M8.5 20H20" /><path d="m14.5 4.5 5 5a1.6 1.6 0 0 1 0 2.3L11 20.4a1.6 1.6 0 0 1-2.3 0l-5-5a1.6 1.6 0 0 1 0-2.3l8.5-8.6a1.6 1.6 0 0 1 2.3 0z" /><path d="m8 9 7 7" /></>} />
);
const IconPlus = () => (
  <AsIcon size={18} path={<path d="M12 5v14M5 12h14" />} />
);
const IconDots = () => (
  <AsIcon
    fill="currentColor"
    path={
      <>
        <circle cx="5" cy="12" r="1.8" stroke="none" />
        <circle cx="12" cy="12" r="1.8" stroke="none" />
        <circle cx="19" cy="12" r="1.8" stroke="none" />
      </>
    }
  />
);
const IconOpen = () => (
  <AsIcon path={<><path d="M14 4h6v6" /><path d="m20 4-8.5 8.5" /><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></>} />
);
const IconTrash = () => (
  <AsIcon path={<><path d="M4 7h16" /><path d="M10 4h4a1 1 0 0 1 1 1v2H9V5a1 1 0 0 1 1-1z" /><path d="M6 7v12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7" /><path d="M10 11v6M14 11v6" /></>} />
);
const IconHeart = ({ filled }) => (
  <AsIcon
    fill={filled ? "currentColor" : "none"}
    path={
      <path d="M20.3 5.9a5 5 0 0 0-7.1 0l-1.2 1.2-1.2-1.2a5 5 0 1 0-7.1 7.1l8.3 8.3 8.3-8.3a5 5 0 0 0 0-7.1z" />
    }
  />
);

/* ---------- Icônes du menu compte ---------- */

function AccIcon({ path, size = 16 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {path}
    </svg>
  );
}

const IconKey = () => (
  <AccIcon path={<><circle cx="7.5" cy="15.5" r="4.5" /><path d="m10.7 12.3 8.3-8.3M16 7l3 3M13 10l3 3" /></>} />
);
const IconDownloadS = () => (
  <AccIcon path={<><path d="M12 3v12m0 0 4-4m-4 4-4-4" /><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" /></>} />
);
const IconPlug = () => (
  <AccIcon path={<><path d="M9 2v6M15 2v6" /><path d="M6 8h12v3a6 6 0 0 1-12 0z" /><path d="M12 17v5" /></>} />
);
const IconExternal = () => (
  <AccIcon path={<><path d="M14 4h6v6" /><path d="m20 4-8.5 8.5" /><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></>} />
);
const IconLogout = () => (
  <AccIcon path={<><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3" /><path d="M10 17l-5-5 5-5M5 12h11" /></>} />
);
const IconChevron = ({ open }) => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    style={{ transform: open ? "rotate(90deg)" : "none", transition: "transform .16s ease" }}
    aria-hidden="true"
  >
    <path d="m9 6 6 6-6 6" />
  </svg>
);


// Ligne d'un modèle en mode Trier : poignée à 6 points à GAUCHE de l'icône.
// `Reorder.Item` (framer-motion) gère elle-même le drag ET l'animation des
// AUTRES lignes qui se poussent en direct pendant le geste — c'est ce qui
// donne l'aperçu fluide demandé, impossible à obtenir avec le drag HTML5 nu
// (qui ne réordonne qu'au `drop`, sans transition).
function SortableModelRow({ m }) {
  return (
    <Reorder.Item
      value={m}
      as="div"
      className="pop-option pop-option-sortable"
      whileDrag={{ scale: 1.02, boxShadow: "0 10px 28px rgba(0,0,0,0.4)", zIndex: 1 }}
      transition={{ type: "spring", stiffness: 500, damping: 34 }}
    >
      <span className="pop-grip" aria-hidden="true">
        <IconGrip />
      </span>
      <span className="pop-model">
        <span className="pop-model-icon">
          <VendorLogo vendor={m.vendor} logo={m.logo} size={20} />
        </span>
        <span className="pop-model-text">
          <span className="pop-model-name">{m.name}</span>
          {m.desc && <span className="pop-model-desc">{m.desc}</span>}
        </span>
      </span>
    </Reorder.Item>
  );
}

/* ---------- Page principale ---------- */

/* ---------- Outils de la section Image ---------- */

// L'ordre ici pilote le menu déroulant de la navbar
const IMAGE_TOOLS = [
  {
    key: "image",
    name: "Créer une image",
    desc: "Génère des images IA",
    icon: <IconPicture />,
  },
  {
    key: "upscale",
    name: "Agrandir",
    desc: "Améliore la définition",
    icon: <IconExpand />,
  },
  {
    key: "erase",
    name: "Gomme magique",
    desc: "Fais disparaître un objet",
    icon: <IconEraser />,
  },
  {
    key: "removebg",
    name: "Enlever le fond",
    desc: "Détoure ton produit",
    icon: <IconScissors />,
  },
  {
    key: "webp",
    name: "Convertir en WebP",
    desc: "Allège tes images — gratuit",
    icon: <IconDownloadS />,
  },
];

/* ---------- Convertisseur WebP (local, gratuit, par lot) ---------- */

// Une erreur de rendu dans un panneau outil faisait tomber TOUTE l'application :
// React démonte l'arbre entier et Next affiche son écran « Application error ».
// Avec cette barrière, seul le panneau fautif est remplacé — la navigation, le
// compte et le reste de l'app continuent de fonctionner, et l'utilisateur voit
// enfin de quoi il s'agit au lieu d'un écran noir.
class PanneauSafe extends React.Component {
  constructor(props) {
    super(props);
    this.state = { erreur: null };
  }

  static getDerivedStateFromError(erreur) {
    return { erreur };
  }

  componentDidCatch(erreur, info) {
    // Trace complète en console pour le diagnostic, message court à l'écran.
    console.error("[panneau]", erreur, info?.componentStack);
  }

  render() {
    if (this.state.erreur) {
      return (
        <div className="tool-empty">
          <div className="empty-state">
            <h2>Cet outil a rencontré un problème</h2>
            <p>
              {this.state.erreur.message || "Erreur inattendue."}
              <br />
              Le reste de l&apos;application fonctionne toujours.
            </p>
            <button
              className="acc-btn primary"
              onClick={() => this.setState({ erreur: null })}
            >
              Réessayer
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const fmtSize = (n) =>
  n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} Mo` : `${Math.round(n / 1024)} ko`;

function WebpPane() {
  const [items, setItems] = useState([]); // { id, name, src, before, after, url, w, h }
  const [quality, setQuality] = useState(82);
  // Les échecs étaient avalés en silence : on déposait un fichier, rien ne se
  // passait, aucun message. C'est exactement ce qui donne « ça ne marche pas ».
  const [erreurs, setErreurs] = useState([]);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const fileRef = useRef(null);

  // Ré-encode un fichier en WebP à la qualité demandée
  const encode = useCallback(async (file, q) => {
    let bitmap;
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      // Cas de loin le plus fréquent : le HEIC des photos iPhone, que Chrome
      // et Firefox ne savent pas décoder (Safari oui, via macOS).
      const heic = /heic|heif/i.test(file.type) || /\.hei[cf]$/i.test(file.name);
      throw new Error(
        heic
          ? "Format HEIC (photo iPhone) : ce navigateur ne sait pas le lire. Exporte en JPEG depuis Photos, ou règle ton iPhone sur « Le plus compatible »."
          : "Image illisible ou format non pris en charge."
      );
    }
    const ratio = Math.min(1, Math.sqrt(MAX_PIXELS / (bitmap.width * bitmap.height)));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * ratio);
    canvas.height = Math.round(bitmap.height * ratio);
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    const blob = await new Promise((r) => canvas.toBlob(r, "image/webp", q / 100));
    if (!blob) throw new Error("Ce navigateur n'encode pas le WebP.");
    return { blob, w: canvas.width, h: canvas.height };
  }, []);

  const addFiles = useCallback(
    async (list) => {
      const files = [...(list || [])].filter((f) => f.type.startsWith("image/"));
      if (!files.length) return;
      setBusy(true);
      const added = [];
      const echecs = [];
      for (const f of files) {
        try {
          const { blob, w, h } = await encode(f, quality);
          added.push({
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            file: f,
            name: f.name.replace(/\.[^.]+$/, "") + ".webp",
            src: URL.createObjectURL(f),
            before: f.size,
            after: blob.size,
            url: URL.createObjectURL(blob),
            w,
            h,
          });
        } catch (e) {
          echecs.push({ nom: f.name, raison: e.message || "Échec de la conversion." });
        }
      }
      setItems((prev) => [...prev, ...added]);
      setErreurs(echecs);
      setBusy(false);
    },
    [encode, quality]
  );

  // Change de qualité → on ré-encode tout le lot
  const requality = useCallback(
    async (q) => {
      setQuality(q);
      if (!items.length) return;
      setBusy(true);
      const next = [];
      for (const it of items) {
        try {
          const { blob } = await encode(it.file, q);
          URL.revokeObjectURL(it.url);
          next.push({ ...it, after: blob.size, url: URL.createObjectURL(blob) });
        } catch {
          next.push(it);
        }
      }
      setItems(next);
      setBusy(false);
    },
    [items, encode]
  );

  const totalBefore = items.reduce((s, i) => s + i.before, 0);
  const totalAfter = items.reduce((s, i) => s + i.after, 0);
  const gain = totalBefore ? Math.round((1 - totalAfter / totalBefore) * 100) : 0;

  const listeErreurs = erreurs.length > 0 && (
    <div className="webp-errors" role="alert">
      <strong>
        {erreurs.length} fichier{erreurs.length > 1 ? "s" : ""} non converti
        {erreurs.length > 1 ? "s" : ""}
      </strong>
      {erreurs.map((e, i) => (
        <div key={i}>
          <span>{e.nom}</span> — {e.raison}
        </div>
      ))}
    </div>
  );

  const input = (
    <input
      ref={fileRef}
      type="file"
      accept="image/*"
      multiple
      hidden
      onChange={(e) => {
        addFiles(e.target.files);
        e.target.value = "";
      }}
    />
  );

  if (!items.length) {
    return (
      // Le dépôt écoute sur tout l'écran, pas seulement le petit encart en
      // pointillés : viser une zone de 500px de large quand toute la page
      // est vide autour n'a aucun sens pour un glisser-déposer.
      <div
        className={`tool-empty ${drag ? "drag-over" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          addFiles(e.dataTransfer.files);
        }}
      >
        <div className={`tool-drop ${drag ? "over" : ""}`}>
          <span className="tool-drop-icon">
            <IconDownloadS />
          </span>
          <h2>CONVERTIR EN WEBP</h2>
          <p>
            Glisse une ou plusieurs images ici. Tout se passe sur ton ordinateur :
            c&apos;est instantané et gratuit.
          </p>
          <button
            className="acc-btn primary tool-import"
            onClick={() => fileRef.current?.click()}
            disabled={busy}
          >
            {busy ? "Conversion…" : "Choisir des images"}
          </button>
          {input}
        </div>
        {listeErreurs}
      </div>
    );
  }

  return (
    <div
      className={`tool-edit ${drag ? "over" : ""}`}
      // Une fois la première image ajoutée, on quitte l'écran vide avec sa
      // zone de dépôt dédiée — mais glisser d'autres fichiers ici devait
      // continuer à fonctionner, pas juste le bouton "Ajouter des images".
      onDragOver={(e) => {
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        addFiles(e.dataTransfer.files);
      }}
    >
      <div className="webp-list">
        {listeErreurs}
        {items.map((it) => {
          const pct = Math.round((1 - it.after / it.before) * 100);
          return (
            <div className="webp-row" key={it.id}>
              <img src={it.src} alt="" />
              <div className="webp-info">
                <div className="webp-name">{it.name}</div>
                <div className="webp-meta">
                  {it.w}×{it.h} · {fmtSize(it.before)} → {fmtSize(it.after)}
                </div>
              </div>
              {/* Un gain négatif signifie que le WebP est plus lourd que
                  l'original : on le dit plutôt que d'afficher un faux gain */}
              <span className={`webp-gain ${pct <= 0 ? "bad" : ""}`}>
                {pct > 0 ? `−${pct}%` : `+${Math.abs(pct)}%`}
              </span>
              <a
                className="webp-dl"
                href={it.url}
                download={it.name}
                title="Télécharger"
                aria-label={`Télécharger ${it.name}`}
              >
                <IconDownload />
              </a>
            </div>
          );
        })}
      </div>

      <aside className="tool-panel">
        <div className="tool-panel-head">
          <span>WebP</span>
          <button
            className="acc-btn"
            onClick={() => {
              items.forEach((i) => {
                URL.revokeObjectURL(i.src);
                URL.revokeObjectURL(i.url);
              });
              setItems([]);
            }}
            disabled={busy}
          >
            Vider
          </button>
        </div>

        <div className="tool-label">Qualité</div>
        <div className="eraser-brush">
          <input
            type="range"
            min="40"
            max="100"
            step="1"
            value={quality}
            aria-label="Qualité de compression WebP"
            onChange={(e) => requality(Number(e.target.value))}
            disabled={busy}
          />
          <span>{quality}</span>
        </div>

        <div className="webp-total">
          <span>{items.length} image{items.length > 1 ? "s" : ""}</span>
          <strong className={gain <= 0 ? "bad" : ""}>
            {gain > 0 ? `−${gain}%` : `+${Math.abs(gain)}%`}
          </strong>
          <span>
            {fmtSize(totalBefore)} → {fmtSize(totalAfter)}
          </span>
        </div>

        <button
          className="acc-btn"
          onClick={() => fileRef.current?.click()}
          disabled={busy}
        >
          Ajouter des images
        </button>
        {input}

        <button
          className="acc-btn primary tool-run"
          disabled={busy}
          onClick={() => {
            // Téléchargements échelonnés : le navigateur bloque les rafales
            items.forEach((it, i) => {
              setTimeout(() => {
                const a = document.createElement("a");
                a.href = it.url;
                a.download = it.name;
                document.body.appendChild(a);
                a.click();
                a.remove();
              }, i * 350);
            });
          }}
        >
          {busy ? "Conversion…" : `Tout télécharger (${items.length})`}
        </button>
      </aside>
    </div>
  );
}

/* ---------- Détourage local (gratuit, dans le navigateur) ---------- */

function RemoveBgPane({ file, url, onBack, onPaidFallback }) {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null); // { pct, label }
  const [result, setResult] = useState(null); // URL blob du PNG détouré
  const [err, setErr] = useState("");

  const run = async () => {
    setBusy(true);
    setErr("");
    setProgress({ pct: 0, label: "Préparation…" });
    try {
      const { removeBackground } = await import("../lib/removeBg");
      const blob = await removeBackground(file, (p) => {
        // Le premier appel télécharge le modèle : on montre l'avancement
        if (p?.status === "progress" && p.total) {
          setProgress({
            pct: Math.round((p.loaded / p.total) * 100),
            label: "Téléchargement du modèle (une seule fois)…",
          });
        } else if (p?.status === "ready" || p?.status === "done") {
          setProgress({ pct: 100, label: "Détourage…" });
        }
      });
      setResult(URL.createObjectURL(blob));
    } catch (e) {
      setErr(e.message || "Le détourage a échoué.");
    }
    setBusy(false);
    setProgress(null);
  };

  return (
    <div className="tool-edit">
      <div className="tool-stage">
        {/* Le damier du fond rend la transparence visible */}
        <img src={result || url} alt="" />
      </div>
      <aside className="tool-panel">
        <div className="tool-panel-head">
          <span>Enlever le fond</span>
          <button className="acc-btn" onClick={onBack} disabled={busy}>
            Changer d&apos;image
          </button>
        </div>

        <p className="tool-note">
          Traitement <strong>local et gratuit</strong> : ton image ne quitte pas
          ton ordinateur et aucun crédit n&apos;est consommé.
        </p>

        {progress && (
          <div className="tool-progress" role="status" aria-live="polite">
            <div className="tool-progress-label">{progress.label}</div>
            <div className="acc-bar">
              <span style={{ width: `${Math.max(3, progress.pct)}%` }} />
            </div>
          </div>
        )}

        {/* Le modèle local peut manquer de mémoire sur certaines machines :
            on propose alors la version serveur, qui coûte 1 crédit */}
        {err && (
          <>
            <div className="acc-alert" role="alert">
              Le détourage local n&apos;a pas pu s&apos;exécuter sur cette machine
              {err ? ` (${err})` : ""}. Tu peux réessayer, ou passer par le
              serveur.
            </div>
            <button className="acc-btn" onClick={onPaidFallback} disabled={busy}>
              Détourer via le serveur ✦ ~1
            </button>
          </>
        )}

        {result ? (
          <>
            <a className="acc-btn primary tool-run" href={result} download="detoure.png">
              Télécharger le PNG
            </a>
            <button className="acc-btn" onClick={() => setResult(null)} disabled={busy}>
              Revoir l&apos;original
            </button>
          </>
        ) : (
          <button className="acc-btn primary tool-run" onClick={run} disabled={busy}>
            {busy ? "Traitement…" : "Enlever le fond — gratuit"}
          </button>
        )}
      </aside>
    </div>
  );
}

/* ---------- Page outil : import puis retouche ---------- */

function ToolSection({
  toolKey,
  tool,
  setTool,
  busy,
  upscaleFactor,
  setUpscaleFactor,
  onPick,
  onRun,
}) {
  const meta = IMAGE_TOOLS.find((t) => t.key === toolKey);
  const fileRef = useRef(null);
  const [drag, setDrag] = useState(false);

  // TOUS les hooks doivent être appelés avant le moindre retour : ce retour se
  // trouvait au-dessus du useState ci-dessus, si bien que la section comptait
  // 1 hook sur WebP et 2 sur les autres outils. Comme le composant n'est pas
  // démonté quand on change d'onglet, React voyait le nombre de hooks changer
  // et s'arrêtait sur « Rendered fewer hooks than expected » (erreur #300) —
  // le plantage en passant vite d'un outil à l'autre.
  // Le convertisseur gère lui-même son import (plusieurs fichiers à la fois).
  if (toolKey === "webp") return <WebpPane />;
  const cost =
    toolKey === "upscale"
      ? upscaleFactor === "4"
        ? 20
        : 10
      : toolKey === "erase"
      ? 3.5
      : 1;

  // --- Écran d'import ---
  if (!tool) {
    return (
      // Même logique que le convertisseur WebP : le dépôt écoute sur tout
      // l'écran, pas seulement le petit encart en pointillés.
      <div
        className={`tool-empty ${drag ? "drag-over" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          const f = [...(e.dataTransfer.files || [])].find((x) =>
            x.type.startsWith("image/")
          );
          if (f) onPick(f);
        }}
      >
        <div className={`tool-drop ${drag ? "over" : ""}`}>
          <span className="tool-drop-icon">{meta.icon}</span>
          <h2>{meta.name.toUpperCase()}</h2>
          <p>{meta.desc}. Glisse une image ici ou importe-la.</p>
          <button
            className="acc-btn primary tool-import"
            onClick={() => fileRef.current?.click()}
            disabled={busy}
          >
            {busy ? "Import…" : "Importer une image"}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onPick(f);
              e.target.value = "";
            }}
          />
        </div>
      </div>
    );
  }

  // --- Détourage : 100 % local, gratuit ---
  if (toolKey === "removebg") {
    return (
      <RemoveBgPane
        file={tool.file}
        url={tool.url}
        onBack={() => setTool(null)}
        onPaidFallback={() => onRun()}
      />
    );
  }

  // --- La gomme a son propre éditeur à masque ---
  if (toolKey === "erase") {
    return (
      <ErasePane
        url={tool.url}
        busy={busy}
        onBack={() => setTool(null)}
        onRun={onRun}
      />
    );
  }

  // --- Agrandir / Détourer : aperçu + panneau de réglages ---
  return (
    <div className="tool-edit">
      <div className="tool-stage">
        <img src={tool.url} alt="" />
      </div>
      <aside className="tool-panel">
        <div className="tool-panel-head">
          <span>{meta.name}</span>
          <button className="acc-btn" onClick={() => setTool(null)} disabled={busy}>
            Changer d&apos;image
          </button>
        </div>

        {toolKey === "upscale" && (
          <>
            <div className="tool-label">Facteur d&apos;agrandissement</div>
            <div className="tool-factors">
              {["2", "4"].map((f) => (
                <button
                  key={f}
                  className={`tool-factor ${upscaleFactor === f ? "on" : ""}`}
                  onClick={() => setUpscaleFactor(f)}
                >
                  ×{f}
                </button>
              ))}
            </div>
          </>
        )}

        {toolKey === "removebg" && (
          <p className="tool-note">
            Le fond est remplacé par de la transparence. Idéal pour tes packshots.
          </p>
        )}

        <button
          className="acc-btn primary tool-run"
          onClick={() => onRun()}
          disabled={busy}
        >
          {busy ? "Traitement…" : `${meta.name} ✦ ~${cost}`}
        </button>
      </aside>
    </div>
  );
}

/* ---------- Gomme à objets (masque peint au pinceau) ---------- */

/* ---------- Cœur du masque : image + canvas de peinture ---------- */
// Partagé par la page « Gomme magique » et la modale ouverte depuis une carte.
// `painted` appartient au PARENT, pas à ce composant. En le dupliquant ici, un
// « Effacer le masque » déclenché depuis le parent remettait son état à false
// sans toucher celui d'ici, resté à true : repeindre ne prévenait plus
// personne, et les boutons « Gommer » et « Effacer » restaient grisés
// jusqu'au rechargement de l'image.
function MaskCore({ url, brush, maskRef, painted, onPaintedChange }) {
  const imgRef = useRef(null);
  const viewRef = useRef(null); // calque visible, peint en accent
  const drawing = useRef(false);
  const last = useRef(null);

  // Deux calques aux mêmes dimensions que l'image source (contrainte
  // Ideogram) : `maskRef` est le vrai masque noir/blanc exporté à l'API,
  // `viewRef` n'est là que pour l'affichage. Deux canvas séparés valent
  // mieux qu'un filtre CSS + mix-blend-mode, qui délavait toute l'image.
  const onImgLoad = () => {
    const img = imgRef.current;
    const m = maskRef.current;
    const v = viewRef.current;
    if (!img || !m || !v) return;
    m.width = v.width = img.naturalWidth;
    m.height = v.height = img.naturalHeight;
    const mc = m.getContext("2d");
    mc.fillStyle = "#fff";
    mc.fillRect(0, 0, m.width, m.height);
    v.getContext("2d").clearRect(0, 0, v.width, v.height);
    onPaintedChange?.(false);
  };

  const stroke = (ctx, p, width, color) => {
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = width;
    if (last.current) {
      ctx.beginPath();
      ctx.moveTo(last.current.x, last.current.y);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(p.x, p.y, width / 2, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  const paint = (e) => {
    if (!drawing.current) return;
    const v = viewRef.current;
    const r = v.getBoundingClientRect();
    const p = {
      x: ((e.clientX - r.left) / r.width) * v.width,
      y: ((e.clientY - r.top) / r.height) * v.height,
    };
    // Pinceau exprimé en pixels écran → converti à l'échelle du canvas
    const w = brush * (v.width / r.width);
    // Noir = zone à régénérer (convention Ideogram), lime pour l'aperçu
    stroke(maskRef.current.getContext("2d"), p, w, "#000");
    stroke(v.getContext("2d"), p, w, "rgba(211, 249, 72, 0.55)");
    last.current = p;
    if (!painted) onPaintedChange?.(true);
  };

  const stop = () => {
    drawing.current = false;
    last.current = null;
  };

  return (
    <div className="eraser-wrap">
      {/* Pas de crossOrigin : on n'exporte que le masque, jamais les pixels
          de l'image — et l'attribut casserait le chargement sur un CDN sans
          en-têtes CORS */}
      <img ref={imgRef} src={url} alt="" onLoad={onImgLoad} />
      <canvas ref={maskRef} className="eraser-mask-hidden" aria-hidden="true" />
      <canvas
        ref={viewRef}
        className="eraser-mask"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture?.(e.pointerId);
          drawing.current = true;
          last.current = null;
          paint(e);
        }}
        onPointerMove={paint}
        onPointerUp={stop}
        onPointerLeave={stop}
      />
    </div>
  );
}

// Remet le masque en blanc et efface l'aperçu
function resetMask(maskRef) {
  const m = maskRef.current;
  if (!m) return;
  const mc = m.getContext("2d");
  mc.fillStyle = "#fff";
  mc.fillRect(0, 0, m.width, m.height);
  const v = m.parentElement?.querySelector(".eraser-mask");
  if (v) v.getContext("2d").clearRect(0, 0, v.width, v.height);
}


/* ---------- Page « Gomme magique » ---------- */

function ErasePane({ url, busy, onBack, onRun }) {
  const maskRef = useRef(null);
  const [brush, setBrush] = useState(48);
  const [painted, setPainted] = useState(false);
  const [prompt, setPrompt] = useState("");

  return (
    <div className="tool-edit">
      <div className="tool-stage">
        <MaskCore
          url={url}
          brush={brush}
          maskRef={maskRef}
          painted={painted}
          onPaintedChange={setPainted}
        />
      </div>
      <aside className="tool-panel">
        <div className="tool-panel-head">
          <span>Gomme magique</span>
          <button className="acc-btn" onClick={onBack} disabled={busy}>
            Changer d&apos;image
          </button>
        </div>

        <p className="tool-note">Peins par-dessus ce que tu veux faire disparaître.</p>

        <div className="tool-label">Pinceau</div>
        <div className="eraser-brush">
          <input
            type="range"
            min="10"
            max="140"
            step="2"
            value={brush}
            aria-label="Taille du pinceau"
            aria-valuetext={`${brush} pixels`}
            onChange={(e) => setBrush(Number(e.target.value))}
          />
          <span>{brush}px</span>
        </div>

        <div className="tool-label">Remplacer par (optionnel)</div>
        <input
          className="text-input"
          placeholder="Laisse vide pour effacer"
          aria-label="Remplacer la zone gommée par (optionnel)"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
        />

        <button
          className="acc-btn"
          onClick={() => {
            resetMask(maskRef);
            setPainted(false);
          }}
          disabled={!painted || busy}
        >
          Effacer le masque
        </button>
        <button
          className="acc-btn primary tool-run"
          onClick={() => onRun(maskRef.current.toDataURL("image/png"), prompt.trim())}
          disabled={!painted || busy}
        >
          {busy ? "Traitement…" : "Gommer ✦ ~3.5"}
        </button>
      </aside>
    </div>
  );
}

/* ---------- Gomme ouverte depuis une carte de la galerie ---------- */

// `url` est résolue par l'appelant (copie archivée sinon URL d'origine) : ce
// composant n'a pas accès au cache d'URL signées, qui vit dans la page.
function EraserModal({ item, url, onClose, onApply }) {
  const maskRef = useRef(null);
  const [brush, setBrush] = useState(48);
  const [painted, setPainted] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const dialogRef = useRef(null);
  useFocusTrap(dialogRef, true);

  return (
    <div
      className="lightbox"
      onClick={onClose}
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Gomme magique"
    >
      <div className="eraser" onClick={(e) => e.stopPropagation()}>
        <div className="eraser-head">
          <span className="eraser-title">
            <IconEraser /> Gomme magique
          </span>
          <span className="eraser-hint">
            Peins par-dessus ce que tu veux faire disparaître
          </span>
          <button className="lb-close" onClick={onClose} aria-label="Fermer la gomme">
            ✕
          </button>
        </div>

        <div className="eraser-stage">
          <MaskCore
            url={url}
            brush={brush}
            maskRef={maskRef}
            painted={painted}
            onPaintedChange={setPainted}
          />
        </div>

        <div className="eraser-tools">
          <label className="eraser-brush">
            Pinceau
            <input
              type="range"
              min="10"
              max="140"
              step="2"
              value={brush}
              aria-valuetext={`${brush} pixels`}
              onChange={(e) => setBrush(Number(e.target.value))}
            />
            <span>{brush}px</span>
          </label>

          <input
            className="text-input eraser-prompt"
            placeholder="Remplacer par… (optionnel)"
            aria-label="Remplacer la zone gommée par (optionnel)"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />

          <button
            className="acc-btn"
            onClick={() => {
              resetMask(maskRef);
              setPainted(false);
            }}
            disabled={!painted}
          >
            Effacer le masque
          </button>
          <button
            className="acc-btn primary"
            onClick={async () => {
              if (!painted || busy) return;
              setBusy(true);
              await onApply(maskRef.current.toDataURL("image/png"), prompt.trim());
            }}
            disabled={!painted || busy}
          >
            {busy ? "Envoi…" : "Gommer ✦ ~3.5"}
          </button>
        </div>
      </div>
    </div>
  );
}


// Voix et musique n'ont pas de vignette visuelle : contrairement à
// image/vidéo, elles ne passent donc pas par la grille masonry (pensée pour
// des cartes carrées avec image/vidéo en fond) mais par une simple liste de
// cartes avec lecteur <audio>.
function AudioList({ items, kind, downloadOne, removeItem, recreateItem, retryItem, credits, creditsError, setAccountOpen }) {
  if (items.length === 0) {
    return (
      <div className="empty-state">
        <div className="ghost-grid" aria-hidden="true">
          <span className="ghost g-wide" />
          <span className="ghost g-wide" />
          <span className="ghost g-wide" />
        </div>
        {credits == null && creditsError ? (
          <>
            <h2>Ajoute ta clé API kie.ai</h2>
            <span>{creditsError}</span>
            <div style={{ display: "flex", gap: 8 }}>
              <button className="acc-btn primary" onClick={() => setAccountOpen(true)}>
                Coller ma clé
              </button>
              <a
                className="acc-btn"
                href="https://kie.ai/api-key"
                target="_blank"
                rel="noreferrer"
                style={{ textAlign: "center", textDecoration: "none" }}
              >
                Obtenir une clé
              </a>
            </div>
          </>
        ) : (
          <>
            <h2>{kind === "speech" ? "Crée ta première voix" : "Crée ta première chanson"}</h2>
            <span>
              {kind === "speech"
                ? "ElevenLabs · Gemini TTS — texte lu à voix haute"
                : "Suno — tes paroles chantées, ou instrumentale"}
            </span>
            <span>⌘/Ctrl + Entrée pour lancer</span>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="audio-list">
      {items.map((it) => {
        const pending = PENDING_STATES.includes(it.state);
        return (
          <div className={`audio-card ${it.state || ""}`} key={it.id}>
            <div className="audio-card-head">
              <span className="card-model">{it.model}</span>
              {it.voice && <span className="audio-tag">{it.voiceName || it.voice}</span>}
              {it.style && <span className="audio-tag">{it.style}</span>}
              {it.instrumental && <span className="audio-tag">Sans paroles</span>}
            </div>
            <p className="audio-card-prompt">{it.prompt}</p>

            {pending && (
              <div className="audio-card-pending">
                <div className="spinner small" />
                {it.state === "generating"
                  ? `Génération…${it.progress ? ` ${it.progress}%` : ""}`
                  : "En file d'attente…"}
              </div>
            )}

            {it.state === "fail" && (
              <div className="audio-card-fail">
                <span>⚠️ {it.failMsg || "Erreur de génération"}</span>
                <button className="acc-btn" onClick={() => retryItem(it)}>
                  Réessayer
                </button>
              </div>
            )}

            {it.state === "success" && it.urls?.length > 0 && (
              <div className="audio-card-tracks">
                {it.urls.map((url, i) => (
                  <div className="audio-track" key={url}>
                    {it.urls.length > 1 && (
                      <span className="audio-track-label">Piste {i + 1}</span>
                    )}
                    <audio controls src={url} preload="none" />
                    <button
                      className="m-rail-btn"
                      data-tip="Télécharger"
                      aria-label="Télécharger"
                      onClick={() => downloadOne(url, "mp3")}
                    >
                      <IconDownload />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="audio-card-actions">
              <button
                className="m-rail-btn"
                data-tip="Recréer"
                aria-label="Recréer avec ces réglages"
                onClick={() => recreateItem(it)}
              >
                <IconRecreate />
              </button>
              <button
                className="m-rail-btn"
                data-tip="Supprimer"
                aria-label="Supprimer"
                onClick={() => removeItem(it.id)}
              >
                <IconTrash />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default function Home() {
  const [section, setSection] = useState("image");
  const [items, setItems] = useState([]);
  const [hydrated, setHydrated] = useState(false);
  const [lightbox, setLightbox] = useState(null);
  const [openMenu, setOpenMenu] = useState(null);
  const [modelSearch, setModelSearch] = useState("");
  const [copied, setCopied] = useState(false);
  const [mediaSize, setMediaSize] = useState(null);

  const openLightbox = (it) => {
    setLightbox(it);
    setCopied(false);
    setMediaSize(null);
  };

  const copyPrompt = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {}
  };

  // ----- Sélection multiple + téléchargement groupé -----
  const [selectedIds, setSelectedIds] = useState(() => new Set());

  const toggleSelect = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };
  const clearSelection = () => setSelectedIds(new Set());

  // Force un vrai téléchargement (jamais de navigation de la page, même en
  // cas d'erreur) : on récupère le fichier via le proxy serveur en blob, puis
  // on déclenche le téléchargement depuis une URL blob same-origin.
  const downloadOne = useCallback(async (url, ext = "png") => {
    if (!url) return;
    try {
      const proxied = `/api/download?url=${encodeURIComponent(url)}&filename=${encodeURIComponent(
        `planche-${Date.now()}.${ext}`
      )}`;
      const res = await fetch(proxied);
      if (!res.ok) {
        // On remonte la raison réelle du serveur : un « Téléchargement
        // impossible » sans cause laisse l'utilisateur — et moi — sans piste.
        const j = await res.json().catch(() => null);
        throw new Error(j?.error || `Téléchargement impossible (${res.status}).`);
      }
      let blob = await res.blob();
      let outExt = ext;
      // Conversion WebP si l'option est active (images uniquement — une vidéo
      // reste en mp4)
      if (webpRef.current && ext !== "mp4") {
        const webp = await blobToWebp(blob);
        if (webp) {
          blob = webp;
          outExt = "webp";
        }
      }
      // L'extension annoncée doit correspondre au contenu servi : le CDN rend
      // souvent du JPEG ou du WebP là où on écrivait « .png » d'office. Un
      // fichier mal nommé s'ouvre mal chez l'utilisateur.
      const EXT_PAR_TYPE = {
        "image/png": "png",
        "image/jpeg": "jpg",
        "image/webp": "webp",
        "image/gif": "gif",
        "video/mp4": "mp4",
        "video/webm": "webm",
      };
      outExt = EXT_PAR_TYPE[blob.type] || outExt;

      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = `planche-${Date.now()}.${outExt}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 4000);
    } catch (e) {
      setError(e.message || "Échec du téléchargement.");
    }
  }, []);

  const downloadSelected = useCallback(() => {
    const toDownload = items.filter((it) => selectedIds.has(it.id) && it.urls?.[0]);
    toDownload.forEach((it, i) => {
      setTimeout(
        // `signedUrlsRef` et non l'état : ce rappel n'était recréé qu'au
        // changement de `items`, alors que les URL signées arrivent APRÈS,
        // dans un effet. Le lot partait donc avec les URL kie.ai d'origine,
        // périmées — alors que le bouton d'une carte seule, lu au rendu,
        // fonctionnait. D'où un échec qui ne touchait que le téléchargement
        // groupé.
        () =>
          downloadOne(
            displayUrls(it, signedUrlsRef.current)[0],
            it.type === "video" ? "mp4" : "png"
          ),
        i * 350
      );
    });
  }, [items, selectedIds, downloadOne]);

  // Message annoncé aux lecteurs d'écran (région aria-live unique, plus bas).
  // Déclaré ici : plusieurs effets l'alimentent, et une constante doit exister
  // avant les effets qui la lisent.
  const [liveMsg, setLiveMsg] = useState("");

  // Suppression irréversible → deux temps : le premier appel arme le bouton,
  // le second supprime. Remplace le confirm() natif (bloqué dans certains
  // contextes, et hors charte visuelle) et protège le raccourci Suppr.
  const [deleteArmed, setDeleteArmed] = useState(false);
  // Montant en attente de confirmation (null = rien à confirmer).
  const [confirmCost, setConfirmCost] = useState(null);

  const deleteSelected = useCallback(() => {
    if (selectedIds.size === 0) return;
    if (!deleteArmed) {
      setDeleteArmed(true);
      return;
    }
    const ids = Array.from(selectedIds);
    // Les fichiers archivés partent avec : la ligne seule laissait des objets
    // orphelins qui remplissaient le quota sans que rien ne les référence.
    const cheminsLiberes = itemsRef.current
      .filter((it) => selectedIds.has(it.id))
      .flatMap((it) => [...(it.storagePaths || []), ...(it.refPaths || [])]);
    setItems((prev) => prev.filter((it) => !selectedIds.has(it.id)));
    if (userRef.current) {
      deleteGenerations(userRef.current.id, ids);
      removeStored(cheminsLiberes);
    }
    setDeleteArmed(false);
    clearSelection();
  }, [selectedIds, deleteArmed]);

  // Le bouton se désarme dès que la sélection change (on ne supprimerait plus
  // le même lot) et au bout de quelques secondes d'inaction.
  useEffect(() => {
    setDeleteArmed(false);
  }, [selectedIds]);

  useEffect(() => {
    if (!deleteArmed) return;
    const t = setTimeout(() => setDeleteArmed(false), 6000);
    return () => clearTimeout(t);
  }, [deleteArmed]);

  // Depuis le clavier, l'armement du bouton n'est visible que si l'on regarde
  // la barre : on l'annonce aussi.
  useEffect(() => {
    if (deleteArmed) setLiveMsg("Confirme la suppression : clique à nouveau ou appuie sur Suppr.");
  }, [deleteArmed]);

  // Clé API + crédits
  const [apiKey, setApiKey] = useState("");
  const [keyDraft, setKeyDraft] = useState("");
  // Signale un échec d'écriture de la clé côté Supabase : c'est cette copie,
  // et elle seule, que le MCP peut lire. Sans indicateur, un échec silencieux
  // laisse croire que tout va bien (la clé fonctionne dans l'app, puisqu'elle
  // reste aussi en localStorage) alors que le MCP restera cassé.
  const [keySyncError, setKeySyncError] = useState(false);
  const [webhookHmacKey, setWebhookHmacKey] = useState("");
  const [webhookKeyDraft, setWebhookKeyDraft] = useState("");
  const [webhookKeySyncError, setWebhookKeySyncError] = useState(false);
  // Clé Grsai (second fournisseur d'images) : même mécanique que la clé kie.ai.
  const [grsaiKey, setGrsaiKey] = useState("");
  const [grsaiKeyDraft, setGrsaiKeyDraft] = useState("");
  const [grsaiKeySyncError, setGrsaiKeySyncError] = useState(false);
  const grsaiKeyRef = useRef("");
  const [grsaiCredits, setGrsaiCredits] = useState(null);
  const [grsaiCreditsError, setGrsaiCreditsError] = useState("");
  const [grsaiRaw, setGrsaiRaw] = useState(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [credits, setCredits] = useState(null);
  const [creditsMax, setCreditsMax] = useState(0);
  const [creditsError, setCreditsError] = useState("");
  const apiKeyRef = useRef("");
  const accountRef = useRef(null);
  const composerRef = useRef(null);
  // Champ de prompt courant, ciblé par le raccourci « / »
  const promptRef = useRef(null);
  const fileInputRef = useRef(null);
  const [dragOver, setDragOver] = useState(false);

  // Auth (Supabase — optionnel)
  const [user, setUser] = useState(null);
  const [authModal, setAuthModal] = useState(null); // null | "login" | "register"
  const [authEmail, setAuthEmail] = useState("");
  const [authPass, setAuthPass] = useState("");

  // Section en construction. Le déverrouillage tient le temps de l'onglet
  // (sessionStorage) : redemander le code à chaque navigation serait pénible,
  // le garder indéfiniment viderait le sens du verrou.
  const [bulkUnlocked, setBulkUnlocked] = useState(false);
  const [bulkCode, setBulkCode] = useState("");
  const [bulkError, setBulkError] = useState("");
  const [bulkLoading, setBulkLoading] = useState(false);
  // Même verrou que bulk, section distincte : Workflows est encore en test.
  const [workflowsUnlocked, setWorkflowsUnlocked] = useState(false);
  const [workflowsCode, setWorkflowsCode] = useState("");
  const [workflowsError, setWorkflowsError] = useState("");
  const [workflowsLoading, setWorkflowsLoading] = useState(false);
  const [authError, setAuthError] = useState("");
  const [authLoading, setAuthLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);

  // Modales : conteneurs du piège de focus. Tant qu'elles sont ouvertes, la
  // tabulation reste dedans, et le focus revient ensuite à son point de départ.
  const lightboxDialogRef = useRef(null);
  const authDialogRef = useRef(null);
  useFocusTrap(lightboxDialogRef, !!lightbox);
  useFocusTrap(authDialogRef, !!authModal);
  const [mcpToken, setMcpToken] = useState("");
  // Section MCP repliée par défaut pour garder le menu compte compact
  const [mcpOpen, setMcpOpen] = useState(false);
  const [chatgptMcpOpen, setChatgptMcpOpen] = useState(false);
  const [apiOpen, setApiOpen] = useState(false);
  const [mcpLoading, setMcpLoading] = useState(false);
  const userRef = useRef(null);
  userRef.current = user;
  // Nombre max d'images de référence du modèle courant, lu par les callbacks
  // d'upload sans les faire dépendre du modèle sélectionné
  const maxRefsRef = useRef({ image: 1, video: 1 });

  // Téléchargement en WebP (préférence locale, lue par downloadOne via un ref
  // pour ne pas recréer le callback à chaque bascule)
  const [webpDownload, setWebpDownload] = useState(false);
  const webpRef = useRef(false);
  webpRef.current = webpDownload;

  useEffect(() => {
    try {
      setWebpDownload(localStorage.getItem(WEBP_STORAGE) === "1");
    } catch {}
  }, []);

  /* ----- Workflows (chaînes de génération, voir WorkflowCanvas) ----- */

  const [workflows, setWorkflows] = useState([]);
  const workflowsRef = useRef(workflows);
  workflowsRef.current = workflows;

  // Poussé immédiatement (comme createFolder) — mais appelé seulement au
  // clic « Enregistrer » du canvas, jamais à chaque déplacement de nœud.
  const saveWorkflow = useCallback((workflow) => {
    const next = [
      ...workflowsRef.current.filter((w) => w.id !== workflow.id),
      workflow,
    ];
    setWorkflows(next);
    try {
      localStorage.setItem(WORKFLOWS_STORAGE, JSON.stringify(next));
    } catch {}
    if (userRef.current) pushWorkflows(userRef.current.id, [workflow]);
  }, []);

  const deleteWorkflow = useCallback((id) => {
    const next = workflowsRef.current.filter((w) => w.id !== id);
    setWorkflows(next);
    try {
      localStorage.setItem(WORKFLOWS_STORAGE, JSON.stringify(next));
    } catch {}
    if (userRef.current) deleteWorkflowCloud(userRef.current.id, id);
  }, []);

  /* ----- Dossiers & favoris ----- */

  const [folders, setFolders] = useState([]);
  const [assetMeta, setAssetMeta] = useState({});
  // Toujours à jour pendant le render, contrairement à une closure de
  // useCallback : évite de pousser vers le cloud une valeur périmée.
  const foldersRef = useRef(folders);
  foldersRef.current = folders;
  const assetMetaRef = useRef(assetMeta);
  assetMetaRef.current = assetMeta;
  // Vue courante de la section Dossiers : "all" | "fav" | "image" | "video" | "static" | folderId
  const [assetView, setAssetView] = useState("all");
  const [assetSearch, setAssetSearch] = useState("");
  // Densité de grille à crans (pas un slider continu) : 5 positions fixes,
  // qui s'aimantent grâce à `step="1"` sur un <input type="range"> dont les
  // bornes sont les index du tableau — le navigateur gère le magnétisme.
  const [colStep, setColStep] = useState(2); // index 2 → 5 colonnes par défaut
  const columns = COLUMN_STEPS[colStep];
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);
  // Carte dont le menu « … » est ouvert (une seule à la fois)
  const [cardMenuId, setCardMenuId] = useState(null);
  // Sous-menu « Ajouter à un dossier » dans le menu « … »
  const [cardMenuFolders, setCardMenuFolders] = useState(false);
  // Sous-menu du facteur d'agrandissement
  const [cardMenuUpscale, setCardMenuUpscale] = useState(false);
  // Image en cours d'édition dans la gomme ({ item }) ou null
  const [eraser, setEraser] = useState(null);
  // Menu déroulant de l'onglet Image. La fermeture est différée : sans ça,
  // le moindre passage hors de la zone (bord, sous-pixel) referme le menu
  // avant que la souris n'atteigne l'entrée visée.
  const [imageMenuOpen, setImageMenuOpen] = useState(false);
  const imageMenuTimer = useRef(null);

  const openImageMenu = useCallback(() => {
    clearTimeout(imageMenuTimer.current);
    setImageMenuOpen(true);
  }, []);

  const closeImageMenuSoon = useCallback(() => {
    clearTimeout(imageMenuTimer.current);
    imageMenuTimer.current = setTimeout(() => setImageMenuOpen(false), 260);
  }, []);
  // Image chargée dans un outil de retouche (upscale / gomme / détourage)
  const [tool, setTool] = useState(null); // { url, name } | null
  const [toolBusy, setToolBusy] = useState(false);
  const [upscaleFactor, setUpscaleFactor] = useState("2");
  // Saisies inline (pas de prompt()/confirm() natifs : ils jurent avec l'UI
  // et sont bloqués dans certains contextes)
  const [newFolderName, setNewFolderName] = useState(null); // null = fermé
  const [renamingId, setRenamingId] = useState(null);
  const [renameValue, setRenameValue] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [pickerNewName, setPickerNewName] = useState(null);

  // Une seule écriture, pilotée par l'état : les mutateurs ne persistent pas
  // eux-mêmes, sinon deux appels successifs (créer un dossier puis y ranger
  // des images) se marchent dessus via des closures périmées.
  // `foldersReady` est un state, pas un ref : au montage les deux effets
  // s'exécutent dans le même commit, et un ref serait déjà à true alors que
  // l'état chargé n'est pas encore appliqué — on écraserait le stockage.
  const [foldersReady, setFoldersReady] = useState(false);

  useEffect(() => {
    const d = loadFolderData();
    setFolders(d.folders);
    setAssetMeta(d.meta);
    setFoldersReady(true);
  }, []);

  useEffect(() => {
    if (!foldersReady) return;
    try {
      localStorage.setItem(
        FOLDERS_STORAGE,
        JSON.stringify({ folders, meta: assetMeta })
      );
    } catch {}
  }, [foldersReady, folders, assetMeta]);

  const metaOf = useCallback(
    (id) => assetMeta[id] || { folders: [], fav: false },
    [assetMeta]
  );

  // Les mutateurs calculent explicitement la valeur suivante (via *Ref, pas
  // via une closure d'updater) pour pouvoir pousser exactement ce qui vient
  // d'être écrit vers Supabase quand l'utilisateur est connecté.
  // Accepte un ou plusieurs identifiants. En boucle sur des appels unitaires,
  // chaque appel repartait de `assetMetaRef.current`, inchangé entre deux
  // appels d'un même gestionnaire : seul le dernier favori survivait en local,
  // alors que tous étaient poussés au cloud — et réapparaissaient à la synchro.
  const toggleFav = useCallback((ids) => {
    const liste = Array.isArray(ids) ? ids : [ids];
    if (!liste.length) return;
    const base = assetMetaRef.current;
    // Sur une sélection multiple, on aligne tout le lot sur le même état plutôt
    // que d'inverser chacun : « mettre en favori » doit être prévisible.
    const cible = liste.length > 1 ? !liste.every((id) => base[id]?.fav) : !base[liste[0]]?.fav;
    const next = { ...base };
    for (const id of liste) {
      next[id] = { ...(base[id] || { folders: [], fav: false }), fav: cible };
    }
    setAssetMeta(next);
    if (userRef.current) {
      for (const id of liste) pushAssetMetaOne(userRef.current.id, id, next[id]);
    }
  }, []);

  const createFolder = useCallback((name) => {
    const clean = (name || "").trim();
    if (!clean) return null;
    const folder = {
      id: `f-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: clean.slice(0, 40),
      createdAt: Date.now(),
    };
    setFolders([...foldersRef.current, folder]);
    if (userRef.current) pushFolders(userRef.current.id, [folder]);
    return folder.id;
  }, []);

  const renameFolder = useCallback((id, name) => {
    const clean = (name || "").trim();
    if (!clean) return;
    let updated = null;
    const next = foldersRef.current.map((f) => {
      if (f.id !== id) return f;
      updated = { ...f, name: clean.slice(0, 40) };
      return updated;
    });
    setFolders(next);
    if (userRef.current && updated) pushFolders(userRef.current.id, [updated]);
  }, []);

  // Supprime le dossier, jamais les images qu'il contient
  const deleteFolder = useCallback((id) => {
    setFolders(foldersRef.current.filter((f) => f.id !== id));
    const nextMeta = {};
    for (const [k, v] of Object.entries(assetMetaRef.current)) {
      nextMeta[k] = { ...v, folders: (v.folders || []).filter((x) => x !== id) };
    }
    setAssetMeta(nextMeta);
    setAssetView((v) => (v === id ? "all" : v));
    if (userRef.current) deleteFolderCloud(userRef.current.id, id);
  }, []);

  const addToFolder = useCallback((ids, folderId) => {
    const next = { ...assetMetaRef.current };
    const changed = [];
    for (const id of ids) {
      const cur = next[id] || { folders: [], fav: false };
      if (!cur.folders.includes(folderId)) {
        next[id] = { ...cur, folders: [...cur.folders, folderId] };
        changed.push(id);
      }
    }
    setAssetMeta(next);
    if (userRef.current) {
      changed.forEach((id) => pushAssetMetaOne(userRef.current.id, id, next[id]));
    }
  }, []);

  const removeFromFolder = useCallback((ids, folderId) => {
    const next = { ...assetMetaRef.current };
    const changed = [];
    for (const id of ids) {
      const cur = next[id];
      if (cur) {
        next[id] = { ...cur, folders: (cur.folders || []).filter((f) => f !== folderId) };
        changed.push(id);
      }
    }
    setAssetMeta(next);
    if (userRef.current) {
      changed.forEach((id) => pushAssetMetaOne(userRef.current.id, id, next[id]));
    }
  }, []);

  const toggleWebp = useCallback(() => {
    setWebpDownload((v) => {
      const next = !v;
      try {
        localStorage.setItem(WEBP_STORAGE, next ? "1" : "0");
      } catch {}
      return next;
    });
  }, []);

  // Form state — image
  const [imgModel, setImgModel] = useState(IMAGE_MODELS[0].id);
  const [imgPrompt, setImgPrompt] = useState("");
  const [imgRatio, setImgRatio] = useState("auto");
  const [imgRes, setImgRes] = useState("1K");
  const [imgRefs, setImgRefs] = useState([]);
  const [imgCount, setImgCount] = useState(1);

  // Form state — video
  const [vidModel, setVidModel] = useState(VIDEO_MODELS[0].id);
  const [vidPrompt, setVidPrompt] = useState("");
  const [vidRatio, setVidRatio] = useState("16:9");
  // Dérivé du premier modèle plutôt que codé en dur : Kling 3.0 accepte "5",
  // mais Gemini Omni (durées 4/6/8/10) non — un premier modèle par défaut
  // dont les durées n'incluent pas "5" affichait un pilule "5s" qui
  // n'existait dans aucun menu tant qu'on ne changeait pas de modèle à la
  // main.
  const [vidDuration, setVidDuration] = useState(VIDEO_MODELS[0].durations?.[0] || "5");
  // Le mode le moins cher par défaut. « pro » coûtait ~30 % de plus sur
  // Kling 3.0 (18 vs 14 crédits/s) sans que ce soit un choix explicite.
  const [vidMode, setVidMode] = useState("std");
  const [vidRes, setVidRes] = useState("720p");
  const [vidAudio, setVidAudio] = useState(true);
  const [vidRefs, setVidRefs] = useState([]);
  const [vidCount, setVidCount] = useState(1);

  // Form state — voix (texte → parole)
  const [speechModel, setSpeechModel] = useState(SPEECH_MODELS[0].id);
  const [speechPrompt, setSpeechPrompt] = useState("");
  const [speechVoice, setSpeechVoice] = useState(SPEECH_MODELS[0].voices[0].id);
  // Réglages fins ElevenLabs — mêmes valeurs par défaut que kie.ai
  const [speechStability, setSpeechStability] = useState(0.5);
  const [speechSimilarity, setSpeechSimilarity] = useState(0.75);
  const [speechStyle, setSpeechStyle] = useState(0);
  const [speechSpeed, setSpeechSpeed] = useState(1);
  const [speechLanguage, setSpeechLanguage] = useState("");

  // Form state — musique (texte → chanson)
  const [musicModel, setMusicModel] = useState(MUSIC_MODELS[0].id);
  const [musicPrompt, setMusicPrompt] = useState("");
  const [musicStyle, setMusicStyle] = useState(MUSIC_MODELS[0].styles[0]);
  const [musicInstrumental, setMusicInstrumental] = useState(false);
  const [musicLanguage, setMusicLanguage] = useState("");

  const [busy, setBusy] = useState(false);
  // Verrou synchrone d'envoi (voir `generate`) : `busy` arrive un rendu trop
  // tard pour bloquer un second clic.
  const busyRef = useRef(false);
  const [error, setError] = useState("");
  // Coûts réels appris via creditsConsumed (calibre les estimations)
  const [learnedCosts, setLearnedCosts] = useState({});
  // Ordre personnalisé des modèles par section : {image: [id, …], video: […], speech: […]}
  const [modelOrder, setModelOrder] = useState({});
  // Mode « Trier » actif dans le menu Modèle (Image/Vidéo partagent le même
  // menu, Voix a le sien — un seul menu Modèle est ouvert à la fois donc pas
  // besoin de le distinguer par section). Se referme tout seul si on change
  // de section ou si le menu Modèle se ferme (clic ailleurs, Échap…).
  const [sortMode, setSortMode] = useState(false);
  useEffect(() => { setSortMode(false); }, [section]);
  useEffect(() => {
    if (openMenu !== "model" && openMenu !== "speechmodel") setSortMode(false);
  }, [openMenu]);

  // ----- Statics : bibliothèque de concepts + réglages -----
  const [concepts, setConcepts] = useState([]); // [{id, dataUrl}]
  const [staticProducts, setStaticProducts] = useState([]); // images produit
  const [statModel, setStatModel] = useState("nano-banana-2");
  const [statRatio, setStatRatio] = useState("4:5");
  const [statCount, setStatCount] = useState(10);
  const [statInstructions, setStatInstructions] = useState("");
  const [statProgress, setStatProgress] = useState(null); // {done, total} pendant lancement
  const conceptInputRef = useRef(null);
  const productInputRef = useRef(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const sectionRef = useRef(section);
  sectionRef.current = section;
  apiKeyRef.current = apiKey;

  const isImage = section === "image";
  const maxCount = isImage ? 8 : 4;
  const count = isImage ? imgCount : vidCount;
  const setCount = isImage ? setImgCount : setVidCount;
  const prompt = isImage ? imgPrompt : vidPrompt;
  const setPrompt = isImage ? setImgPrompt : setVidPrompt;
  const refs = isImage ? imgRefs : vidRefs;
  // Rendu à deux endroits possibles selon qu'il y a déjà des miniatures ou
  // non (voir plus bas) : calculé une fois ici pour ne pas dupliquer le JSX.
  const refBoutonAjout = refs.length < (maxRefsRef.current[isImage ? "image" : "video"] || 0) && (
    <button
      className="ref-add"
      title="Ajouter une image (glisse-dépose ou Ctrl+V aussi)"
      aria-label="Ajouter une image de référence"
      onClick={() => fileInputRef.current?.click()}
    >
      <IconPlus />
    </button>
  );

  const authHeaders = useCallback(() => {
    return {
      ...(apiKeyRef.current ? { "x-api-key": apiKeyRef.current } : {}),
      ...(grsaiKeyRef.current ? { "x-grsai-key": grsaiKeyRef.current } : {}),
    };
  }, []);

  /* ----- Crédits ----- */

  // Valide la clé Grsai ET lit son solde (un seul appel) : tant qu'elle est
  // vide, rien à afficher ni à demander.
  const fetchGrsaiCredits = useCallback(async () => {
    if (!grsaiKeyRef.current) {
      setGrsaiCredits(null);
      setGrsaiCreditsError("");
      return;
    }
    try {
      const res = await fetch("/api/grsai-credits", { headers: authHeaders() });
      const json = await res.json();
      if (res.ok) {
        setGrsaiCredits(typeof json.credits === "number" ? json.credits : -1);
        setGrsaiRaw(json.raw ?? null);
        setGrsaiCreditsError("");
      } else {
        setGrsaiCredits(null);
        setGrsaiCreditsError(json.error || "Erreur Grsai");
      }
    } catch {
      setGrsaiCreditsError("Erreur réseau");
    }
  }, [authHeaders]);

  const fetchCredits = useCallback(async () => {
    fetchGrsaiCredits();
    try {
      const res = await fetch("/api/credits", { headers: authHeaders() });
      const json = await res.json();
      if (res.ok) {
        setCredits(json.credits);
        setCreditsError("");
        setCreditsMax((prev) => {
          const next = Math.max(prev, json.credits);
          try {
            localStorage.setItem(CREDITS_MAX_STORAGE, String(next));
          } catch {}
          return next;
        });
      } else {
        setCredits(null);
        setCreditsError(json.error || "Erreur crédits");
      }
    } catch {
      setCreditsError("Erreur réseau");
    }
  }, [authHeaders, fetchGrsaiCredits]);

  useEffect(() => {
    setItems(loadHistory());
    try {
      const k = localStorage.getItem(API_KEY_STORAGE) || "";
      setApiKey(k);
      setKeyDraft(k);
      apiKeyRef.current = k;
      const wk = localStorage.getItem(WEBHOOK_KEY_STORAGE) || "";
      setWebhookHmacKey(wk);
      setWebhookKeyDraft(wk);
      const gk = localStorage.getItem(GRSAI_KEY_STORAGE) || "";
      setGrsaiKey(gk);
      setGrsaiKeyDraft(gk);
      grsaiKeyRef.current = gk;
      setCreditsMax(Number(localStorage.getItem(CREDITS_MAX_STORAGE)) || 0);
      setLearnedCosts(JSON.parse(localStorage.getItem(LEARNED_COSTS_STORAGE) || "{}"));
      setModelOrder(JSON.parse(localStorage.getItem(MODEL_ORDER_STORAGE) || "{}"));
      setWorkflows(JSON.parse(localStorage.getItem(WORKFLOWS_STORAGE) || "[]"));
      setConcepts(JSON.parse(localStorage.getItem(CONCEPTS_STORAGE) || "[]"));
      setStaticProducts(JSON.parse(localStorage.getItem(STATIC_PRODUCTS_STORAGE) || "[]"));
    } catch {}
    setHydrated(true);
    fetchCredits();
  }, [fetchCredits]);

  const learnCost = useCallback((key, credits) => {
    if (!key || !credits || credits <= 0) return;
    setLearnedCosts((prev) => {
      if (prev[key] === credits) return prev;
      const next = { ...prev, [key]: credits };
      try {
        localStorage.setItem(LEARNED_COSTS_STORAGE, JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  // `framer-motion` (Reorder.Group) appelle ça en continu pendant le glisser
  // — potentiellement à chaque frame — avec le tableau d'ids déjà dans son
  // nouvel ordre : local + localStorage se mettent à jour tout de suite (pour
  // que l'aperçu reste fluide), mais la poussée Supabase est débounced, sinon
  // un seul geste de glisser spammerait le réseau de dizaines de requêtes.
  const modelOrderPushTimer = useRef(null);
  const setModelOrderList = useCallback((section, ids) => {
    setModelOrder((prev) => {
      const next = { ...prev, [section]: ids };
      try {
        localStorage.setItem(MODEL_ORDER_STORAGE, JSON.stringify(next));
      } catch {}
      if (userRef.current) {
        clearTimeout(modelOrderPushTimer.current);
        modelOrderPushTimer.current = setTimeout(() => {
          pushSettings(userRef.current.id, { modelOrder: next });
        }, 500);
      }
      return next;
    });
  }, []);

  // Interroger kie.ai chaque minute même onglet caché, c'est ~1400 appels pour
  // une journée d'onglet ouvert, pour un chiffre que personne ne regarde. On
  // suspend en arrière-plan et on rafraîchit au retour, ce qui donne en prime
  // un solde à jour dès le premier coup d'œil.
  useEffect(() => {
    let timer = null;

    const stop = () => {
      clearInterval(timer);
      timer = null;
    };
    const start = () => {
      if (timer) return;
      timer = setInterval(fetchCredits, CREDITS_INTERVAL);
    };

    const onVisibility = () => {
      if (document.hidden) {
        stop();
      } else {
        fetchCredits();
        start();
      }
    };

    if (!document.hidden) start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [fetchCredits]);

  const saveKey = useCallback(async () => {
    const k = keyDraft.trim();
    setApiKey(k);
    apiKeyRef.current = k;
    try {
      localStorage.setItem(API_KEY_STORAGE, k);
    } catch {}
    setKeySyncError(false);
    if (userRef.current) {
      const res = await pushSettings(userRef.current.id, { kieApiKey: k });
      if (!res?.ok) setKeySyncError(true);
    }
    setCredits(null);
    fetchCredits();
  }, [keyDraft, fetchCredits]);

  const saveWebhookKey = useCallback(async () => {
    const k = webhookKeyDraft.trim();
    setWebhookHmacKey(k);
    try {
      localStorage.setItem(WEBHOOK_KEY_STORAGE, k);
    } catch {}
    setWebhookKeySyncError(false);
    if (userRef.current) {
      const res = await pushSettings(userRef.current.id, { webhookHmacKey: k });
      if (!res?.ok) setWebhookKeySyncError(true);
    }
  }, [webhookKeyDraft]);

  const saveGrsaiKey = useCallback(async () => {
    const k = grsaiKeyDraft.trim();
    setGrsaiKey(k);
    grsaiKeyRef.current = k;
    try {
      localStorage.setItem(GRSAI_KEY_STORAGE, k);
    } catch {}
    setGrsaiKeySyncError(false);
    if (userRef.current) {
      const res = await pushSettings(userRef.current.id, { grsaiApiKey: k });
      if (!res?.ok) setGrsaiKeySyncError(true);
    }
    setGrsaiCredits(null);
    fetchGrsaiCredits();
  }, [grsaiKeyDraft, fetchGrsaiCredits]);

  // ----- Auth Supabase (optionnel) -----

  const runSync = useCallback(async (uid) => {
    setSyncing(true);
    try {
      const currentItems = itemsRef.current.length > 0 ? itemsRef.current : loadHistory();
      const currentConcepts = (() => { try { return JSON.parse(localStorage.getItem(CONCEPTS_STORAGE) || "[]"); } catch { return []; } })();
      const currentProducts = (() => { try { return JSON.parse(localStorage.getItem(STATIC_PRODUCTS_STORAGE) || "[]"); } catch { return []; } })();
      const currentFolderData = loadFolderData();
      const local = {
        items: currentItems,
        concepts: currentConcepts,
        products: currentProducts,
        folders: currentFolderData.folders,
        assetMeta: currentFolderData.meta,
        kieApiKey: apiKeyRef.current,
        webhookHmacKey: (() => { try { return localStorage.getItem(WEBHOOK_KEY_STORAGE) || ""; } catch { return ""; } })(),
        grsaiApiKey: (() => { try { return localStorage.getItem(GRSAI_KEY_STORAGE) || ""; } catch { return ""; } })(),
        creditsMax: Number(localStorage.getItem(CREDITS_MAX_STORAGE)) || 0,
        learnedCosts: (() => { try { return JSON.parse(localStorage.getItem(LEARNED_COSTS_STORAGE) || "{}"); } catch { return {}; } })(),
        modelOrder: (() => { try { return JSON.parse(localStorage.getItem(MODEL_ORDER_STORAGE) || "{}"); } catch { return {}; } })(),
        workflows: (() => { try { return JSON.parse(localStorage.getItem(WORKFLOWS_STORAGE) || "[]"); } catch { return []; } })(),
      };
      const merged = await fullSync(uid, local);
      setItems(merged.items);
      setConcepts(merged.concepts);
      setStaticProducts(merged.products);
      setFolders(merged.folders || []);
      setAssetMeta(merged.assetMeta || {});
      if (merged.kieApiKey && merged.kieApiKey !== apiKeyRef.current) {
        setApiKey(merged.kieApiKey);
        setKeyDraft(merged.kieApiKey);
        apiKeyRef.current = merged.kieApiKey;
        try { localStorage.setItem(API_KEY_STORAGE, merged.kieApiKey); } catch {}
      }
      if (merged.grsaiApiKey) {
        setGrsaiKey(merged.grsaiApiKey);
        setGrsaiKeyDraft(merged.grsaiApiKey);
        grsaiKeyRef.current = merged.grsaiApiKey;
        try { localStorage.setItem(GRSAI_KEY_STORAGE, merged.grsaiApiKey); } catch {}
      }
      if (merged.webhookHmacKey) {
        setWebhookHmacKey(merged.webhookHmacKey);
        setWebhookKeyDraft(merged.webhookHmacKey);
        try { localStorage.setItem(WEBHOOK_KEY_STORAGE, merged.webhookHmacKey); } catch {}
      }
      setCreditsMax(merged.creditsMax);
      setLearnedCosts(merged.learnedCosts);
      try { localStorage.setItem(LEARNED_COSTS_STORAGE, JSON.stringify(merged.learnedCosts)); } catch {}
      setModelOrder(merged.modelOrder || {});
      try { localStorage.setItem(MODEL_ORDER_STORAGE, JSON.stringify(merged.modelOrder || {})); } catch {}
      setWorkflows(merged.workflows || []);
      try { localStorage.setItem(WORKFLOWS_STORAGE, JSON.stringify(merged.workflows || [])); } catch {}
      fetchCredits();
    } catch (e) {
      console.error("Sync error:", e);
    }
    setSyncing(false);
  }, [fetchCredits]);

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session?.user) {
        setUser(session.user);
        runSync(session.user.id);
      }
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user || null);
    });
    return () => subscription.unsubscribe();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleAuth = useCallback(async (mode) => {
    if (!supabase) return;
    setAuthError("");
    setAuthLoading(true);
    try {
      const email = authEmail.trim();
      const pass = authPass;
      if (!email || !pass) { setAuthError("Email et mot de passe requis."); setAuthLoading(false); return; }
      if (pass.length < 6) { setAuthError("Mot de passe : 6 caractères minimum."); setAuthLoading(false); return; }
      let result;
      if (mode === "register") {
        result = await supabase.auth.signUp({ email, password: pass });
        if (result.error) throw result.error;
        if (result.data?.user) {
          setUser(result.data.user);
          await runSync(result.data.user.id);
        }
      } else {
        result = await supabase.auth.signInWithPassword({ email, password: pass });
        if (result.error) throw result.error;
        setUser(result.data.user);
        await runSync(result.data.user.id);
      }
      setAuthModal(null);
      setAuthEmail("");
      setAuthPass("");
    } catch (e) {
      setAuthError(e.message || "Erreur d'authentification.");
    }
    setAuthLoading(false);
  }, [authEmail, authPass, runSync]);

  // Le déverrouillage survit à un changement d'onglet dans l'app, pas à la
  // fermeture du navigateur.
  useEffect(() => {
    try {
      if (sessionStorage.getItem(BULK_UNLOCK_KEY) === "1") setBulkUnlocked(true);
      if (sessionStorage.getItem(WORKFLOWS_UNLOCK_KEY) === "1") setWorkflowsUnlocked(true);
    } catch {}
  }, []);

  // Le code part au serveur : le vérifier ici l'aurait mis dans le bundle
  // JavaScript, donc lisible par n'importe qui. Le serveur vérifie aussi que
  // le compte connecté est bien celui du propriétaire. Partagé par bulk et
  // workflows : même mécanique, code et clé sessionStorage différents.
  const unlockSection = useCallback(async (section, code) => {
    const { data: { session } } = supabase
      ? await supabase.auth.getSession()
      : { data: { session: null } };
    const res = await fetch("/api/access", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(session?.access_token
          ? { Authorization: `Bearer ${session.access_token}` }
          : {}),
      },
      body: JSON.stringify({ code, section }),
    });
    const json = await res.json().catch(() => ({}));
    return { ok: res.ok, error: json.error };
  }, []);

  const unlockBulk = useCallback(async () => {
    const code = bulkCode.trim();
    if (!code) return;
    setBulkError("");
    setBulkLoading(true);
    try {
      const { ok, error } = await unlockSection("bulk", code);
      if (!ok) {
        setBulkError(error || "Accès refusé.");
      } else {
        setBulkUnlocked(true);
        setBulkCode("");
        try {
          sessionStorage.setItem(BULK_UNLOCK_KEY, "1");
        } catch {}
      }
    } catch {
      setBulkError("Erreur réseau.");
    }
    setBulkLoading(false);
  }, [bulkCode, unlockSection]);

  const unlockWorkflows = useCallback(async () => {
    const code = workflowsCode.trim();
    if (!code) return;
    setWorkflowsError("");
    setWorkflowsLoading(true);
    try {
      const { ok, error } = await unlockSection("workflows", code);
      if (!ok) {
        setWorkflowsError(error || "Accès refusé.");
      } else {
        setWorkflowsUnlocked(true);
        setWorkflowsCode("");
        try {
          sessionStorage.setItem(WORKFLOWS_UNLOCK_KEY, "1");
        } catch {}
      }
    } catch {
      setWorkflowsError("Erreur réseau.");
    }
    setWorkflowsLoading(false);
  }, [workflowsCode, unlockSection]);

  // Fermeture centralisée : sans remise à zéro de l'étape, rouvrir la modale
  // après l'avoir fermée sur l'écran du code afficherait un champ code isolé,
  // sans l'adresse à laquelle il a été envoyé.
  const closeAuth = useCallback(() => {
    setAuthModal(null);
    setAuthError("");
    // On vide le mot de passe : le laisser dans l'état le garderait en mémoire
    // et pré-rempli si l'utilisateur rouvre la fenêtre.
    setAuthPass("");
  }, []);

  // Purge complète à la déconnexion.
  //
  // Sans elle, tout restait dans le navigateur : historique, clé API kie.ai,
  // bibliothèque, dossiers. Un second utilisateur qui se connectait ensuite sur
  // la même machine voyait `runSync` remonter les données du premier dans SON
  // compte — y compris la clé API, puisque la fusion promeut la valeur locale
  // quand le cloud est vide, ce qui est le cas d'un compte neuf. C'était la
  // fuite la plus grave de l'application.
  //
  // `foldersReady` repasse à false : sinon l'effet de persistance réécrirait
  // l'état vidé par-dessus les dossiers du compte suivant avant son chargement.
  const handleLogout = useCallback(async () => {
    if (!supabase) return;
    await supabase.auth.signOut();

    for (const cle of [
      STORAGE_KEY,
      API_KEY_STORAGE,
      CONCEPTS_STORAGE,
      STATIC_PRODUCTS_STORAGE,
      CREDITS_MAX_STORAGE,
      LEARNED_COSTS_STORAGE,
      MODEL_ORDER_STORAGE,
      FOLDERS_STORAGE,
      WORKFLOWS_STORAGE,
      WEBHOOK_KEY_STORAGE,
      GRSAI_KEY_STORAGE,
    ]) {
      try {
        localStorage.removeItem(cle);
      } catch {}
    }
    // Le réglage WebP est une préférence d'appareil, pas une donnée de compte :
    // on le laisse.

    setUser(null);
    setMcpToken("");
    setAccountOpen(false);
    setItems([]);
    setApiKey("");
    setKeyDraft("");
    apiKeyRef.current = "";
    setWebhookHmacKey("");
    setWebhookKeyDraft("");
    setGrsaiKey("");
    setGrsaiKeyDraft("");
    grsaiKeyRef.current = "";
    setGrsaiCredits(null);
    setGrsaiCreditsError("");
    setConcepts([]);
    setStaticProducts([]);
    setFolders([]);
    setAssetMeta({});
    setFoldersReady(false);
    setLearnedCosts({});
    setModelOrder({});
    setWorkflows([]);
    setCredits(null);
    setCreditsMax(0);
    setSignedUrls({});
    clearSignedCache();
    setSection("image");
    clearSelection();

    // Le déverrouillage de la section en construction est lié au COMPTE, pas
    // à l'appareil : le laisser en place permettait au compte suivant ouvert
    // dans le même onglet d'y entrer sans code ni autorisation.
    setBulkUnlocked(false);
    setBulkCode("");
    setBulkError("");
    setWorkflowsUnlocked(false);
    setWorkflowsCode("");
    setWorkflowsError("");
    try {
      sessionStorage.removeItem(BULK_UNLOCK_KEY);
      sessionStorage.removeItem(WORKFLOWS_UNLOCK_KEY);
    } catch {}
  }, [clearSelection]);

  const generateMcpToken = useCallback(async () => {
    if (!supabase) return;
    setMcpLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const res = await fetch("/api/mcp-token", {
        method: "POST",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const json = await res.json();
      if (json.token) setMcpToken(json.token);
    } finally {
      setMcpLoading(false);
    }
  }, []);

  // Ferme menus au clic extérieur
  useEffect(() => {
    const onClick = (e) => {
      if (accountOpen && accountRef.current && !accountRef.current.contains(e.target)) {
        setAccountOpen(false);
      }
      if (openMenu && !e.target.closest?.(".pop-wrap")) {
        setOpenMenu(null);
      }
      if (cardMenuId && !e.target.closest?.(".m-more-wrap")) {
        setCardMenuId(null);
        // Les sous-menus sont partagés entre les cartes : les laisser ouverts
        // ferait apparaître la carte suivante déjà dépliée.
        setCardMenuFolders(false);
        setCardMenuUpscale(false);
      }
      // Le sélecteur de dossier de la barre de sélection restait ouvert
      // indéfiniment tant qu'on ne recliquait pas sur son bouton.
      if (folderPickerOpen && !e.target.closest?.(".sel-folder")) {
        setFolderPickerOpen(false);
        setPickerNewName(null);
      }
      // Le menu "Image" ne se fermait qu'au survol sorti (onMouseLeave) ou à
      // la perte de focus : sur tactile, ni l'un ni l'autre ne se produit
      // après un tap ailleurs sur la page, le menu restait ouvert pour de
      // bon.
      if (imageMenuOpen && !e.target.closest?.(".nav-drop")) {
        setImageMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [accountOpen, openMenu, cardMenuId, folderPickerOpen, imageMenuOpen]);

  // Le survol de l'onglet « Image » arme une fermeture différée : sans ce
  // nettoyage, un démontage en plein délai laisse un setState orphelin.
  useEffect(() => () => clearTimeout(imageMenuTimer.current), []);

  /* ----- Historique ----- */

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(0, 200)));
    } catch {}
    if (userRef.current && !syncing) {
      const finished = items.filter((it) => it.state === "success" || it.state === "fail");
      if (finished.length > 0) pushGenerations(userRef.current.id, finished);
    }
  }, [items, hydrated, syncing]);

  /* ----- Archivage permanent ----- */

  // kie.ai supprime les fichiers générés au bout de 14 jours et les images de
  // référence envoyées au bout de 3. Sans copie, les dossiers finissent par
  // ranger des vignettes mortes. On recopie donc chaque génération réussie dans
  // Supabase Storage.
  //
  // L'effet balaie tout l'historique, pas seulement ce qui vient de finir :
  // il rattrape ainsi les générations d'avant la fonctionnalité et celles dont
  // la réponse s'est perdue (onglet fermé en cours de copie).
  const archiveQueue = useRef(new Set());
  // Message d'installation incomplète, affiché dans le menu compte : sans ça
  // l'archivage échouerait en silence et les images continueraient d'expirer
  // sans que rien ne le signale.
  const [archiveNotice, setArchiveNotice] = useState("");

  useEffect(() => {
    if (!hydrated || !user || !supabase) return;

    const todo = items.filter(
      (it) =>
        it.state === "success" &&
        it.urls?.length &&
        !it.storagePaths?.length &&
        // Sans ce test, les vidéos repartaient à chaque chargement : elles ne
        // sont pas archivées (ARCHIVE_VIDEOS = false), donc `storagePaths`
        // reste vide à vie et le filtre les reprenait indéfiniment.
        (it.archiveState || "pending") === "pending" &&
        !archiveQueue.current.has(it.id)
    );
    if (!todo.length) return;

    let cancelled = false;

    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) return;

      // En série : archiver dix générations de front saturerait la connexion
      // pour un gain nul, la copie n'étant pas dans le chemin critique.
      for (const it of todo) {
        if (cancelled) return;
        archiveQueue.current.add(it.id);
        try {
          const res = await fetch("/api/archive", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              id: it.id,
              type: it.type,
              urls: it.urls,
              refs: it.refs || [],
            }),
          });
          const json = await res.json().catch(() => ({}));
          if (cancelled) return;

          // 503 = supabase-storage.sql pas encore exécuté. On arrête la série
          // sans rien marquer : l'archivage reprendra tel quel une fois le SQL
          // passé, alors qu'un marquage « failed » exclurait ces générations
          // pour de bon.
          if (res.status === 503) {
            setArchiveNotice(json.error || "");
            return;
          }

          // 507 = quota d'archivage atteint. On arrête la série, mais sans rien
          // marquer en base : le quota est un état passager (l'utilisateur peut
          // faire de la place), alors qu'un marquage « skipped » exclurait ces
          // générations pour toujours. La file en mémoire suffit à ne pas
          // réessayer dans cette session ; le prochain chargement reprendra, et
          // le serveur refuse avant tout téléchargement, donc c'est peu coûteux.
          if (res.status === 507) {
            setArchiveNotice(
              "Espace de sauvegarde plein : les nouvelles images ne sont plus archivées."
            );
            return;
          }
          if (!res.ok) continue;

          setItems((prev) =>
            prev.map((p) =>
              p.id === it.id
                ? {
                    ...p,
                    storagePaths: json.storagePaths || [],
                    refPaths: json.refPaths || [],
                    archiveState: json.state || "done",
                  }
                : p
            )
          );
        } catch {
          // Réseau coupé : on garde l'identifiant dans la file. Le sondage met
          // `items` à jour toutes les 4 s, donc relâcher ici ferait réessayer
          // en boucle tant que la connexion est absente. La reprise se fera au
          // prochain chargement de la page.
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [items, hydrated, user]);

  /* ----- URL signées des médias archivés ----- */

  // Le seau est privé : chaque affichage réclame une URL signée temporaire.
  // `signPaths` mutualise et met en cache, donc rappeler cet effet à chaque
  // changement de `items` ne coûte du réseau que pour les chemins nouveaux.
  const [signedUrls, setSignedUrls] = useState({});
  // Lu par les rappels mémorisés (retouches) : passer par l'état les
  // recréerait à chaque signature d'URL, donc en permanence au défilement.
  const signedUrlsRef = useRef({});
  signedUrlsRef.current = signedUrls;

  useEffect(() => {
    if (!user || !supabase) return;
    const paths = collectPaths(items);
    if (!paths.length) return;
    let cancelled = false;
    signPaths(paths).then((map) => {
      if (!cancelled) setSignedUrls((prev) => ({ ...prev, ...map }));
    });
    return () => {
      cancelled = true;
    };
  }, [items, user]);

  // Les URL signées d'un compte ne valent rien pour le suivant — mais on ne
  // nettoie QUE sur une vraie déconnexion. `user` vaut null au montage, le
  // temps que getSession() réponde : purger là rendait le cache persistant
  // inutile et faisait resigner toute la galerie à chaque rechargement.
  const etaitConnecte = useRef(false);
  useEffect(() => {
    if (user) {
      etaitConnecte.current = true;
    } else if (etaitConnecte.current) {
      etaitConnecte.current = false;
      clearSignedCache();
      setSignedUrls({});
    }
  }, [user]);

  /* ----- Polling ----- */

  useEffect(() => {
    let timer = null;

    const tick = async () => {
      const pending = itemsRef.current.filter(
        (it) => it.taskId && PENDING_STATES.includes(it.state)
      );
      if (pending.length === 0) return;
      try {
        const ids = pending.map((p) => p.taskId).join(",");
        const res = await fetch(`/api/task?ids=${encodeURIComponent(ids)}`, {
          headers: authHeaders(),
        });
        const { results } = await res.json();
        if (!results) return;
        const byId = Object.fromEntries(results.map((r) => [r.taskId, r]));
        // Ce calcul se faisait AVANT dans l'updater de setItems, qui ne
        // s'exécute qu'à la phase de rendu suivante : `anyFinished` valait donc
        // toujours false au moment du test, et le solde de crédits ne se
        // rafraîchissait jamais en fin de génération (seulement toutes les
        // 60 s). `learnCost` y était aussi appelé, soit un effet de bord dans
        // une fonction censée être pure — doublé en mode strict.
        const termines = itemsRef.current.filter((it) => {
          const r = byId[it.taskId];
          return r && PENDING_STATES.includes(it.state) && !PENDING_STATES.includes(r.state);
        });

        for (const it of termines) {
          const r = byId[it.taskId];
          if (r.state === "success" && r.creditsConsumed) {
            learnCost(it.costKey, r.creditsConsumed);
          }
        }

        setItems((prev) =>
          prev.map((it) => {
            const r = byId[it.taskId];
            if (!r) return it;
            return {
              ...it,
              state: r.state,
              urls: r.urls?.length ? r.urls : it.urls,
              failMsg: r.failMsg || it.failMsg,
              progress: r.progress,
              // Ce qui a réellement été facturé, pour l'afficher plus tard.
              creditsConsumed: r.creditsConsumed ?? it.creditsConsumed ?? null,
            };
          })
        );

        if (termines.length) fetchCredits();
      } catch {}
    };

    // On ralentit en arrière-plan au lieu de couper : une vidéo prend plusieurs
    // minutes, et l'utilisateur qui revient doit trouver son rendu prêt, pas
    // une carte encore marquée « en cours ». Le retour à l'onglet déclenche un
    // relevé immédiat, donc l'affichage est juste dès le premier regard.
    const schedule = () => {
      clearInterval(timer);
      timer = setInterval(tick, document.hidden ? POLL_INTERVAL_HIDDEN : POLL_INTERVAL);
    };

    const onVisibility = () => {
      if (!document.hidden) tick();
      schedule();
    };

    schedule();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [authHeaders, fetchCredits, learnCost]);

  /* ----- Références (upload / drop / paste) ----- */

  const addFiles = useCallback(
    (fileList, target) => {
      const files = Array.from(fileList || []).filter((f) => f.type.startsWith("image/"));
      if (files.length === 0) return;
      const forImage = target === "image";
      const setRefs = forImage ? setImgRefs : setVidRefs;
      const max = Math.min(
        maxRefsRef.current[forImage ? "image" : "video"] ?? 1,
        MAX_IMG_REFS
      );
      setError("");

      files.slice(0, max).forEach((file) => {
        const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const preview = URL.createObjectURL(file);
        setRefs((prev) => {
          if (prev.length >= max) return prev;
          return [...prev, { id, preview, uploading: true }].slice(0, max);
        });

        // Vignette locale conservée avec la génération : les URLs kie.ai
        // expirent en 3 jours, l'historique afficherait sinon une image morte
        makeThumb(file).then((thumb) => {
          if (thumb) setRefs((prev) => prev.map((it) => (it.id === id ? { ...it, thumb } : it)));
        });

        const fd = new FormData();
        fd.append("file", file);
        fetch("/api/upload", { method: "POST", headers: authHeaders(), body: fd })
          .then(async (r) => ({ ok: r.ok, j: await r.json() }))
          .then(({ ok, j }) => {
            setRefs((prev) =>
              prev.map((it) =>
                it.id !== id
                  ? it
                  : ok && j.url
                  ? { ...it, url: j.url, uploading: false }
                  : { ...it, uploading: false, error: j.error || "Échec de l'upload" }
              )
            );
            if (!ok) setError(j.error || "Échec de l'upload.");
          })
          .catch((e) => {
            setRefs((prev) =>
              prev.map((it) => (it.id === id ? { ...it, uploading: false, error: e.message } : it))
            );
            setError("Échec de l'upload : " + e.message);
          });
      });
    },
    [authHeaders]
  );

  // Ajoute des images à la bibliothèque statics (concepts ou produit)
  const addLibraryFiles = useCallback(async (fileList, target) => {
    const files = Array.from(fileList || []).filter((f) => f.type.startsWith("image/"));
    if (files.length === 0) return;
    setError("");
    const setLib = target === "product" ? setStaticProducts : setConcepts;
    for (const file of files) {
      try {
        const dataUrl = await fileToDataUrl(file);
        setLib((prev) => [
          ...prev,
          { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, dataUrl },
        ]);
      } catch {}
    }
  }, []);

  const addUrlRef = useCallback((url, target) => {
    const forImage = target === "image";
    const setRefs = forImage ? setImgRefs : setVidRefs;
    const max = Math.min(
      maxRefsRef.current[forImage ? "image" : "video"] ?? 1,
      MAX_IMG_REFS
    );
    const item = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      url,
      preview: url,
      uploading: false,
    };
    setRefs((prev) => [...prev, item].slice(0, max));
  }, []);

  useEffect(() => {
    const onPaste = (e) => {
      const files = e.clipboardData?.files;
      if (files && files.length > 0) {
        e.preventDefault();
        if (sectionRef.current === "statics") {
          addLibraryFiles(files, "concept");
        } else {
          addFiles(files, sectionRef.current);
        }
        return;
      }
      const text = e.clipboardData?.getData("text/plain")?.trim();
      const tag = document.activeElement?.tagName;
      if (
        text &&
        /^https?:\/\/\S+\.(png|jpe?g|webp|gif)(\?\S*)?$/i.test(text) &&
        tag !== "TEXTAREA" &&
        tag !== "INPUT"
      ) {
        addUrlRef(text, sectionRef.current);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [addFiles, addUrlRef, addLibraryFiles]);

  const removeRef = useCallback((id, target) => {
    const setRefs = target === "image" ? setImgRefs : setVidRefs;
    setRefs((prev) => prev.filter((it) => it.id !== id));
  }, []);

  /* ----- Statics : bibliothèque persistante ----- */

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(CONCEPTS_STORAGE, JSON.stringify(concepts));
      localStorage.setItem(STATIC_PRODUCTS_STORAGE, JSON.stringify(staticProducts));
    } catch {
      setError("Bibliothèque pleine : supprime quelques concepts (stockage navigateur saturé).");
    }
    if (userRef.current && !syncing) {
      pushLibrary(userRef.current.id, concepts, staticProducts);
    }
  }, [concepts, staticProducts, hydrated, syncing]);

  /* ----- Statics : génération en masse ----- */

  const generateStatics = useCallback(async () => {
    // `busy` ne devient vrai qu'au prochain rendu : un double-clic rapide (ou
    // Cmd+Entrée maintenu) lançait deux fois le lot. Le ref, lui, est vrai
    // immédiatement.
    if (busyRef.current) return;
    setError("");
    if (concepts.length === 0) {
      setError("Ajoute d'abord au moins un concept dans le dossier.");
      return;
    }
    const n = Math.min(Math.max(Math.round(statCount) || 1, 1), 100);

    busyRef.current = true;
    setBusy(true);
    setStatProgress({ done: 0, total: n });
    try {
      // 1. Upload des concepts + produits vers kie.ai (URLs fraîches)
      const uploadOne = async (dataUrl) => {
        const fd = new FormData();
        fd.append("file", dataUrlToBlob(dataUrl), "ref.jpg");
        const r = await fetch("/api/upload", { method: "POST", headers: authHeaders(), body: fd });
        const j = await r.json();
        if (!r.ok || !j.url) throw new Error(j.error || "Échec upload référence");
        return j.url;
      };
      const conceptUrls = [];
      for (const c of concepts) conceptUrls.push(await uploadOne(c.dataUrl));
      const productUrls = [];
      for (const p of staticProducts) productUrls.push(await uploadOne(p.dataUrl));

      // 2. Lance N générations (concepts + angles tournés en boucle)
      const modelObj =
        IMAGE_MODELS.find((m) => m.id === statModel || m.i2iId === statModel) ||
        IMAGE_MODELS[0];
      // Nano Banana n'a pas de palier de résolution : `?.[0]` renvoie
      // `undefined`, que costKey() gère déjà (il retombe sur "-").
      const statRes = modelObj.resolutions?.[0];
      // Les statics partent toujours d'images de référence → variante i2i
      const modelId = modelObj.i2iId || modelObj.id;
      const theCostKey = costKey(modelId, modelObj, { resolution: statRes });

      // Vignettes réduites depuis les dataUrl déjà en bibliothèque, pour que
      // l'historique reste lisible après expiration des URLs kie.ai
      const shrink = async (dataUrl) => {
        try {
          const blob = await (await fetch(dataUrl)).blob();
          return await makeThumb(blob);
        } catch {
          return null;
        }
      };
      const conceptThumbs = [];
      for (const c of concepts) conceptThumbs.push(await shrink(c.dataUrl));
      const productThumbs = [];
      for (const p of staticProducts) productThumbs.push(await shrink(p.dataUrl));

      let launched = 0;
      const runOne = async (i) => {
        const conceptUrl = conceptUrls[i % conceptUrls.length];
        const angle = STATIC_ANGLES[i % STATIC_ANGLES.length];
        // On demande une COMPOSITION, pas un discours. Le modèle ne doit
        // produire aucun texte : il l'orthographie mal, et surtout il
        // inventerait des avis, des notes ou des chiffres qu'aucun client n'a
        // jamais donnés. L'emplacement reste libre pour y poser ensuite un
        // vrai message.
        const prompt =
          `Reprends la composition de cette créa publicitaire (première image de référence) : ` +
          `cadrage, mise en page, équilibre des masses, traitement de la lumière` +
          (productUrls.length ? `, mais avec MON produit (images suivantes), reproduit à l'identique` : "") +
          `. Variante ${i + 1} : angle « ${angle} ». ` +
          `Laisse libres les zones où figurait du texte : fond uni ou dégradé, sans rien y écrire. ` +
          `Contraintes strictes : aucun texte, mot, chiffre, note, étoile ni logo dans l'image ; ` +
          `aucune capture d'avis ni d'interface ; aucune déformation du produit.` +
          (statInstructions.trim() ? ` Consignes : ${statInstructions.trim()}` : "");

        const refUrls = [conceptUrl, ...productUrls].slice(0, modelObj.maxRefs || 1);
        const refThumbs = [
          conceptThumbs[i % conceptThumbs.length],
          ...productThumbs,
        ].slice(0, modelObj.maxRefs || 1);
        const { input } = buildRequest(modelObj, {
          prompt,
          ratio: statRatio,
          resolution: statRes,
          refs: refUrls,
        });

        const res = await fetch("/api/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({ model: modelId, input, count: 1 }),
        });
        const json = await res.json();
        const t = json.tasks?.[0] || { error: json.error || "Erreur" };
        const now = Date.now();
        setItems((prev) => [
          {
            id: `${now}-${i}-${Math.random().toString(36).slice(2, 7)}`,
            type: "static",
            model: modelObj.name,
            modelId,
            prompt,
            aspectRatio: statRatio,
            refs: refUrls,
            refThumbs,
            resolution: statRes,
            costKey: theCostKey,
            taskId: t.taskId || null,
            state: t.taskId ? "waiting" : "fail",
            failMsg: t.error || "",
            urls: [],
            createdAt: now,
          },
          ...prev,
        ]);
        launched++;
        setStatProgress({ done: launched, total: n });
      };

      // Concurrence limitée à 3 pour ne pas saturer l'API
      const queue = Array.from({ length: n }, (_, i) => i);
      const workers = Array.from({ length: 3 }, async () => {
        while (queue.length) {
          const i = queue.shift();
          await runOne(i);
        }
      });
      await Promise.all(workers);
      fetchCredits();
    } catch (e) {
      setError(e.message || "Erreur pendant la génération des statics.");
    } finally {
      busyRef.current = false;
      setBusy(false);
      setStatProgress(null);
    }
  }, [concepts, staticProducts, statModel, statRatio, statCount, statInstructions, authHeaders, fetchCredits]);

  /* ----- Génération ----- */

  const currentImgModel = useMemo(() => IMAGE_MODELS.find((m) => m.id === imgModel), [imgModel]);
  const currentVidModel = useMemo(() => VIDEO_MODELS.find((m) => m.id === vidModel), [vidModel]);
  const currentModel = isImage ? currentImgModel : currentVidModel;
  maxRefsRef.current = {
    image: currentImgModel.maxRefs ?? 0,
    video: currentVidModel.maxRefs ?? 0,
  };

  const currentSpeechModel = useMemo(
    () => SPEECH_MODELS.find((m) => m.id === speechModel) || SPEECH_MODELS[0],
    [speechModel]
  );
  const orderedSpeechModels = useMemo(
    () => applyModelOrder(SPEECH_MODELS, modelOrder.speech),
    [modelOrder.speech]
  );
  const currentMusicModel = useMemo(
    () => MUSIC_MODELS.find((m) => m.id === musicModel) || MUSIC_MODELS[0],
    [musicModel]
  );
  // La voix choisie n'a de sens que pour le modèle courant : ElevenLabs et
  // Gemini n'ont pas les mêmes identifiants de voix. Changer de modèle sans
  // recaler `speechVoice` enverrait un ID inconnu au mauvais fournisseur.
  useEffect(() => {
    if (!currentSpeechModel.voices.some((v) => v.id === speechVoice)) {
      setSpeechVoice(currentSpeechModel.voices[0].id);
    }
  }, [currentSpeechModel, speechVoice]);
  // V3 n'accepte que 0/0.5/1 pour la stabilité (voir SPEECH_MODELS) : sans ce
  // recalage, une valeur choisie sur un slider continu (Multilingue/Turbo)
  // partirait telle quelle vers V3 et se ferait remplacer en silence par 0.5
  // côté buildInput — la carte afficherait un réglage que la génération
  // n'a en fait pas utilisé.
  useEffect(() => {
    if (currentSpeechModel.stabilityMode === "discrete" && ![0, 0.5, 1].includes(speechStability)) {
      const plusProche = [0, 0.5, 1].reduce((a, b) =>
        Math.abs(b - speechStability) < Math.abs(a - speechStability) ? b : a
      );
      setSpeechStability(plusProche);
    }
  }, [currentSpeechModel, speechStability]);
  // multilingual-v2 refuse `language_code` (erreur API) : on vide le réglage
  // en changeant pour ce modèle plutôt que de laisser une langue choisie sur
  // Turbo/V3 traîner silencieusement dans l'état.
  useEffect(() => {
    if (!currentSpeechModel.supportsLanguage && speechLanguage) {
      setSpeechLanguage("");
    }
  }, [currentSpeechModel, speechLanguage]);

  // Coût affiché sur le bouton Générer : réel si appris, sinon estimation (~).
  // L'ID effectif tient compte de la bascule GPT → image-to-image quand des
  // images de référence sont présentes (le prix diffère).
  const effectiveModelId =
    isImage && currentModel.i2iId && imgRefs.length > 0
      ? currentModel.i2iId
      : !isImage && currentModel.i2vId && vidRefs.length > 0
        ? currentModel.i2vId
        : currentModel.id;
  // Mêmes annulations conditionnelles qu'à l'enregistrement (voir `theCostKey`
  // dans `generate`) : sans ça les deux clés ne coïncidaient jamais pour une
  // vidéo, et le coût réel appris n'était jamais réutilisé — le bouton
  // affichait « ~ » à vie.
  const costOpts = isImage
    ? { resolution: imgRes }
    : {
        resolution: currentModel.resolutions ? vidRes : null,
        mode: currentModel.modes ? vidMode : null,
        duration: vidDuration,
        audio: currentModel.audio ? vidAudio : false,
      };
  const currentCostKey = costKey(effectiveModelId, currentModel, costOpts);
  const learnedUnit = learnedCosts[currentCostKey];
  const unitCost = learnedUnit ?? estimateCost(currentModel, costOpts);
  const totalCost = unitCost * count;
  // `generate` est mémorisé : passer par une ref évite de le recréer à chaque
  // changement de réglage, tout en lisant toujours le coût courant.
  const totalCostRef = useRef(0);
  totalCostRef.current = totalCost;

  // Toute modification du coût annule la confirmation en cours : sinon on
  // confirmerait 300 crédits et on en paierait 1 200 après un changement de
  // réglage.
  useEffect(() => {
    setConfirmCost((v) => (v != null && v !== totalCost ? null : v));
  }, [totalCost]);
  const costIsEstimate = learnedUnit == null;

  // Coût statics
  const statModelObj = IMAGE_MODELS.find((m) => m.id === statModel) || IMAGE_MODELS[1];
  const statResolution = statModelObj.resolutions?.[0];
  const statModelId = statModelObj.i2iId || statModelObj.id;
  const statKey = costKey(statModelId, statModelObj, { resolution: statResolution });
  const statUnit =
    learnedCosts[statKey] ?? estimateCost(statModelObj, { resolution: statResolution });
  const statN = Math.min(Math.max(Math.round(statCount) || 1, 1), 100);
  const statTotal = statUnit * statN;
  const statIsEstimate = learnedCosts[statKey] == null;

  // Coût voix : dépend de la longueur du texte (voir `generateAudio`), donc
  // toujours recalculé via la formule du modèle, jamais depuis
  // `learnedCosts` (qui figerait le prix d'UN texte pour tous les autres).
  const speechCost = estimateCost(currentSpeechModel, { prompt: speechPrompt });

  // Coût musique : tarif fixe par génération, donc `learnedCosts` fonctionne
  // ici comme pour image/vidéo/statics.
  const musicCostKey = costKey(currentMusicModel.id, currentMusicModel, {});
  const musicCost = learnedCosts[musicCostKey] ?? estimateCost(currentMusicModel, {});
  const musicIsEstimate = learnedCosts[musicCostKey] == null;

  const generate = useCallback(async () => {
    // Même garde que pour les statics : le bouton n'est désactivé qu'au rendu
    // suivant, donc deux clics rapprochés (ou deux Cmd+Entrée) passaient.
    if (busyRef.current) return;
    setError("");
    setOpenMenu(null);
    const forImage = sectionRef.current === "image";
    const thePrompt = (forImage ? imgPrompt : vidPrompt).trim();
    if (!thePrompt) {
      setError("Écris un prompt d'abord.");
      return;
    }

    // Garde de dépense. Rien ne comparait le coût au solde : une vidéo 4K de
    // 15 s en 4 exemplaires part à plus de 12 000 crédits sur un simple clic.
    // On refuse ce qui dépasse le solde, et on demande confirmation au-delà
    // d'un seuil — deux clics pour une grosse dépense, aucun pour les petites.
    const coutPrevu = totalCostRef.current;
    if (credits != null && coutPrevu > credits) {
      setError(
        `Solde insuffisant : ${coutPrevu} crédits nécessaires, ${credits} disponibles.`
      );
      return;
    }
    if (coutPrevu >= SEUIL_CONFIRMATION && confirmCost !== coutPrevu) {
      setConfirmCost(coutPrevu);
      return;
    }
    setConfirmCost(null);

    const activeRefs = forImage ? imgRefs : vidRefs;
    if (activeRefs.some((r) => r.uploading)) {
      setError("Attends la fin de l'upload des images de référence.");
      return;
    }

    // Le schéma d'input diffère par modèle → chaque modèle expose son builder
    const m = forImage ? currentImgModel : currentVidModel;
    const aspectRatio = forImage ? imgRatio : vidRatio;
    const n = forImage ? imgCount : vidCount;
    const usableRefs = activeRefs.filter((r) => r.url).slice(0, m.maxRefs ?? 1);
    const usedRefs = usableRefs.map((r) => r.url);
    // Vignettes locales : survivent à l'expiration des URLs kie.ai (3 jours)
    const usedRefThumbs = usableRefs.map((r) => r.thumb || null);

    const { model, input } = buildRequest(m, {
      prompt: thePrompt,
      ratio: aspectRatio,
      resolution: forImage ? imgRes : vidRes,
      duration: vidDuration,
      mode: vidMode,
      audio: m.audio ? vidAudio : false,
      refs: usedRefs,
    });

    busyRef.current = true;
    setBusy(true);
    try {
      const res = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ model, input, count: n }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Erreur serveur.");
        return;
      }
      const modelName = m.name;
      // `model` = ID réellement envoyé (variante i2i/i2v s'il y a des
      // références) → coût appris rangé sous la bonne clé
      const theCostKey = costKey(
        model,
        m,
        forImage
          ? { resolution: imgRes }
          : {
              resolution: m.resolutions ? vidRes : null,
              mode: m.modes ? vidMode : null,
              duration: vidDuration,
              audio: m.audio ? vidAudio : false,
            }
      );
      const now = Date.now();
      const newItems = json.tasks.map((t, i) => ({
        id: `${now}-${i}-${Math.random().toString(36).slice(2, 7)}`,
        type: forImage ? "image" : "video",
        model: modelName,
        modelId: model,
        prompt: thePrompt,
        aspectRatio,
        refs: usedRefs,
        refThumbs: usedRefThumbs,
        resolution: forImage ? imgRes : m.resolutions ? vidRes : null,
        duration: forImage ? null : vidDuration,
        mode: forImage ? null : m.modes ? vidMode : null,
        audio: forImage ? null : m.audio ? vidAudio : null,
        costKey: theCostKey,
        taskId: t.taskId || null,
        state: t.taskId ? "waiting" : "fail",
        failMsg: t.error || "",
        urls: [],
        createdAt: now,
      }));
      setItems((prev) => [...newItems, ...prev]);
      fetchCredits();
      const failed = json.tasks.filter((t) => t.error);
      if (failed.length === json.tasks.length) {
        setError(failed[0].error);
      }
    } catch (e) {
      setError(e.message || "Erreur réseau.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [
    imgPrompt, vidPrompt, currentImgModel, currentVidModel,
    imgRatio, imgRes, imgRefs, imgCount,
    vidRatio, vidDuration, vidMode, vidRes, vidAudio, vidRefs, vidCount,
    authHeaders, fetchCredits, credits, confirmCost,
  ]);

  // Voix et musique partagent un même flux (pas de références image, pas de
  // format/résolution) : un seul callback pour les deux plutôt que dupliquer
  // `generate` ci-dessus, qui est lui pensé pour le duo image/vidéo.
  const generateAudio = useCallback(async () => {
    if (busyRef.current) return;
    setError("");
    setOpenMenu(null);
    const forSpeech = sectionRef.current === "speech";
    const thePrompt = (forSpeech ? speechPrompt : musicPrompt).trim();
    // La musique instrumentale n'a pas besoin de paroles : `prompt` sert de
    // texte chanté au sens strict côté Suno (voir MUSIC_MODELS.buildInput),
    // donc rien à écrire quand il n'y a justement pas de chant.
    if (!thePrompt && !(!forSpeech && musicInstrumental)) {
      setError(forSpeech ? "Écris un texte à lire d'abord." : "Écris les paroles d'abord (ou coche Instrumental).");
      return;
    }

    const m = forSpeech ? currentSpeechModel : currentMusicModel;
    const opts = forSpeech
      ? {
          prompt: thePrompt,
          voice: speechVoice,
          stability: speechStability,
          similarityBoost: speechSimilarity,
          style: speechStyle,
          speed: speechSpeed,
          languageCode: speechLanguage,
          refs: [],
        }
      : {
          prompt: thePrompt,
          style: musicStyle,
          instrumental: musicInstrumental,
          languageCode: musicLanguage,
          refs: [],
        };

    // Le coût voix dépend de la longueur du texte : contrairement à la
    // musique (tarif fixe), s'appuyer sur `learnedCosts` figerait le prix
    // appris lors d'UNE génération et l'appliquerait ensuite à des textes de
    // toute autre longueur. On recalcule donc toujours via la formule pour
    // la voix, et on garde `learnedCosts` (comme image/vidéo) pour la
    // musique, dont le tarif est bien fixe.
    const coutPrevu = forSpeech
      ? estimateCost(m, opts)
      : learnedCosts[costKey(m.id, m, opts)] ?? estimateCost(m, opts);
    if (credits != null && coutPrevu > credits) {
      setError(
        `Solde insuffisant : ${formatCost(coutPrevu)} crédits nécessaires, ${credits} disponibles.`
      );
      return;
    }
    if (coutPrevu >= SEUIL_CONFIRMATION && confirmCost !== coutPrevu) {
      setConfirmCost(coutPrevu);
      return;
    }
    setConfirmCost(null);

    const { model, input } = buildRequest(m, opts);

    busyRef.current = true;
    setBusy(true);
    try {
      const res = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ model, input, count: 1 }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Erreur serveur.");
        return;
      }
      const theCostKey = costKey(model, m, opts);
      const now = Date.now();
      const newItems = json.tasks.map((t, i) => ({
        id: `${now}-${i}-${Math.random().toString(36).slice(2, 7)}`,
        type: forSpeech ? "speech" : "music",
        model: m.name,
        modelId: model,
        prompt: thePrompt,
        voice: forSpeech ? speechVoice : null,
        // Le nom lisible (« James — grave… ») plutôt que l'ID brut envoyé à
        // l'API, pour l'étiquette affichée sur la carte.
        voiceName: forSpeech
          ? currentSpeechModel.voices.find((v) => v.id === speechVoice)?.name || speechVoice
          : null,
        style: forSpeech ? null : musicStyle,
        instrumental: forSpeech ? null : musicInstrumental,
        // Réglages fins ElevenLabs, conservés pour le bouton « Recréer »
        // (voir `recreateItem`) — `null` côté musique, sans objet.
        stability: forSpeech ? speechStability : null,
        similarityBoost: forSpeech ? speechSimilarity : null,
        speechStyle: forSpeech ? speechStyle : null,
        speed: forSpeech ? speechSpeed : null,
        languageCode: forSpeech ? speechLanguage : musicLanguage || null,
        costKey: theCostKey,
        taskId: t.taskId || null,
        state: t.taskId ? "waiting" : "fail",
        failMsg: t.error || "",
        urls: [],
        createdAt: now,
      }));
      setItems((prev) => [...newItems, ...prev]);
      fetchCredits();
      const failed = json.tasks.filter((t) => t.error);
      if (failed.length === json.tasks.length) setError(failed[0].error);
    } catch (e) {
      setError(e.message || "Erreur réseau.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [
    speechPrompt, musicPrompt, currentSpeechModel, currentMusicModel,
    speechVoice, speechStability, speechSimilarity, speechStyle, speechSpeed, speechLanguage,
    musicStyle, musicInstrumental, musicLanguage, learnedCosts,
    authHeaders, fetchCredits, credits, confirmCost,
  ]);

  const removeItem = (id) => {
    const cible = itemsRef.current.find((it) => it.id === id);
    setItems((prev) => prev.filter((it) => it.id !== id));
    // L'identifiant reste sinon dans la sélection : compteur faux et
    // téléchargement groupé incomplet.
    setSelectedIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    if (userRef.current) {
      deleteGeneration(userRef.current.id, id);
      removeStored([...(cible?.storagePaths || []), ...(cible?.refPaths || [])]);
    }
  };
  // Recharge le prompt + modèle + réglages + image de référence d'une
  // génération passée dans le composer, prêt à relancer (bouton "Recréer").
  /* ----- Retouches (agrandir / détourer / gommer) ----- */

  // Envoie un blob ou dataURL au File Upload API et renvoie son URL kie.ai
  const uploadBlob = useCallback(
    async (blobOrDataUrl, filename = "image.png") => {
      const blob =
        typeof blobOrDataUrl === "string"
          ? await (await fetch(blobOrDataUrl)).blob()
          : blobOrDataUrl;
      const fd = new FormData();
      fd.append("file", blob, filename);
      const r = await fetch("/api/upload", { method: "POST", headers: authHeaders(), body: fd });
      const j = await r.json();
      if (!r.ok || !j.url) throw new Error(j.error || "Échec de l'upload");
      return j.url;
    },
    [authHeaders]
  );

  const runTransform = useCallback(
    async (item, key, { option, maskUrl, prompt: tPrompt } = {}) => {
      const t = findTransform(key);
      const sourceUrl = displayUrls(item, signedUrlsRef.current)[0];
      if (!t || !sourceUrl) return;
      // Les retouches n'avaient pas la garde de `generate` : deux clics
      // rapprochés lançaient deux tâches, donc deux facturations.
      if (busyRef.current) return;
      busyRef.current = true;
      setError("");
      try {
        const input = t.buildInput({ imageUrl: sourceUrl, option, maskUrl, prompt: tPrompt });
        const res = await fetch("/api/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({ model: t.id, input, count: 1 }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Erreur serveur.");
        const task = json.tasks?.[0];
        if (!task?.taskId) throw new Error(task?.error || "Tâche non créée.");

        const now = Date.now();
        setItems((prev) => [
          {
            id: `${now}-${Math.random().toString(36).slice(2, 7)}`,
            // Le résultat reste une image : il rejoint la galerie normalement
            type: "image",
            model: t.name + (option ? ` ${option}×` : ""),
            modelId: t.id,
            prompt: `${t.name} — d'après « ${(item.prompt || "").slice(0, 80)} »`,
            aspectRatio: item.aspectRatio,
            // La source sert de référence visuelle dans l'historique
            refs: [sourceUrl],
            refThumbs: [null],
            resolution: item.resolution,
            costKey: `${t.id}|${option || "-"}`,
            taskId: task.taskId,
            state: "waiting",
            failMsg: "",
            urls: [],
            createdAt: now,
          },
          ...prev,
        ]);
        fetchCredits();
      } catch (e) {
        setError(e.message || "Retouche impossible.");
      } finally {
        busyRef.current = false;
      }
    },
    [authHeaders, fetchCredits]
  );

  const recreateItem = useCallback(
    (it) => {
      if (it.type === "speech") {
        const m = SPEECH_MODELS.find((x) => x.id === it.modelId);
        setSection("speech");
        setSpeechPrompt(it.prompt);
        if (m) {
          setSpeechModel(m.id);
          if (it.voice && m.voices.some((v) => v.id === it.voice)) setSpeechVoice(it.voice);
        }
        if (typeof it.stability === "number") setSpeechStability(it.stability);
        if (typeof it.similarityBoost === "number") setSpeechSimilarity(it.similarityBoost);
        if (typeof it.speechStyle === "number") setSpeechStyle(it.speechStyle);
        if (typeof it.speed === "number") setSpeechSpeed(it.speed);
        setSpeechLanguage(it.languageCode || "");
      } else if (it.type === "music") {
        setSection("music");
        setMusicPrompt(it.prompt);
        if (it.style) setMusicStyle(it.style);
        setMusicInstrumental(!!it.instrumental);
        setMusicLanguage(it.languageCode || "");
      } else if (it.type === "video") {
        // `x.i2vId` en plus de `x.id` : une vidéo lancée depuis une image est
        // enregistrée sous l'identifiant image-vers-vidéo du modèle. Sans ça,
        // 8 modèles sur 14 n'étaient jamais retrouvés, et on relançait avec le
        // modèle courant en lui appliquant les réglages de l'ancien — une
        // génération fausse, et facturée.
        const m = VIDEO_MODELS.find((x) => x.id === it.modelId || x.i2vId === it.modelId);
        setSection("video");
        setVidPrompt(it.prompt);
        if (m) setVidModel(m.id);
        if (it.aspectRatio) setVidRatio(it.aspectRatio);
        if (it.duration) setVidDuration(it.duration);
        if (it.mode) setVidMode(it.mode);
        if (it.resolution) setVidRes(it.resolution);
        // Le son n'était pas restauré : recréer une vidéo muette avec la
        // pastille Son restée active doublait le prix sur Kling 2.6.
        setVidAudio(!!it.audio);
        setVidRefs(
          it.refs?.length
            ? [{ id: `${Date.now()}`, url: it.refs[0], preview: it.refs[0], uploading: false }]
            : []
        );
      } else {
        const m = IMAGE_MODELS.find((x) => x.id === it.modelId || x.i2iId === it.modelId);
        setSection(it.type === "static" ? "image" : "image");
        setImgPrompt(it.prompt);
        if (m) setImgModel(m.id);
        if (it.resolution) setImgRes(it.resolution);
        if (it.aspectRatio) setImgRatio(it.aspectRatio);
        setImgRefs(
          (it.refs || []).map((url, i) => ({
            id: `${Date.now()}-${i}`,
            url,
            preview: url,
            uploading: false,
          }))
        );
      }
      setLightbox(null);
      clearSelection();
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    []
  );

  // Relance une génération en échec avec EXACTEMENT les mêmes réglages,
  // directement depuis ce que la carte a gardé en mémoire — sans passer par
  // le composer. `recreateItem` (ci-dessus) ne fait que recharger les champs
  // du composer : sur une carte déjà en échec, ses valeurs sont souvent déjà
  // celles du composer (rien n'est vidé après un envoi), donc cliquer
  // « Réessayer » ne semblait rien faire. Ici on relance pour de vrai, et on
  // met à jour LA MÊME carte en place plutôt que d'en créer une nouvelle.
  const retryItem = useCallback(
    async (it) => {
      if (busyRef.current) return;
      setError("");

      let m;
      let opts;
      if (it.type === "image") {
        m = IMAGE_MODELS.find((x) => x.id === it.modelId || x.i2iId === it.modelId) || IMAGE_MODELS[0];
        opts = { prompt: it.prompt, ratio: it.aspectRatio, resolution: it.resolution, refs: it.refs || [] };
      } else if (it.type === "video") {
        m = VIDEO_MODELS.find((x) => x.id === it.modelId || x.i2vId === it.modelId) || VIDEO_MODELS[0];
        opts = {
          prompt: it.prompt,
          ratio: it.aspectRatio,
          resolution: it.resolution,
          duration: it.duration,
          mode: it.mode,
          audio: !!it.audio,
          refs: it.refs || [],
        };
      } else if (it.type === "speech") {
        m = SPEECH_MODELS.find((x) => x.id === it.modelId) || SPEECH_MODELS[0];
        opts = {
          prompt: it.prompt,
          voice: it.voice,
          stability: it.stability,
          similarityBoost: it.similarityBoost,
          style: it.speechStyle,
          speed: it.speed,
          languageCode: it.languageCode,
          refs: [],
        };
      } else if (it.type === "music") {
        m = MUSIC_MODELS.find((x) => x.id === it.modelId) || MUSIC_MODELS[0];
        opts = {
          prompt: it.prompt,
          style: it.style,
          instrumental: !!it.instrumental,
          languageCode: it.languageCode,
          refs: [],
        };
      } else {
        return;
      }

      const { model, input } = buildRequest(m, opts);
      busyRef.current = true;
      setBusy(true);
      try {
        const res = await fetch("/api/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({ model, input, count: 1 }),
        });
        const json = await res.json();
        if (!res.ok) {
          setError(json.error || "Erreur serveur.");
          return;
        }
        const task = json.tasks?.[0];
        const now = Date.now();
        setItems((prev) =>
          prev.map((p) =>
            p.id === it.id
              ? {
                  ...p,
                  taskId: task?.taskId || null,
                  state: task?.taskId ? "waiting" : "fail",
                  failMsg: task?.error || "",
                  urls: [],
                  createdAt: now,
                }
              : p
          )
        );
        fetchCredits();
        if (task?.error) setError(task.error);
      } catch (e) {
        setError(e.message || "Erreur réseau.");
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [authHeaders, fetchCredits]
  );

  const sectionType = section === "statics" ? "static" : section;
  const visibleItems = items.filter((it) => it.type === sectionType);

  /* ----- Section Dossiers : filtrage + regroupement par jour ----- */

  const isAssets = section === "assets";
  const isBulk = section === "bulk";
  const isWorkflows = section === "workflows";
  const isAudioSection = section === "speech" || section === "music";

  // La sélection ne survit pas à un changement de vue. Sinon la barre annonçait
  // « 5 sélectionnées » pour des cartes devenues invisibles, le composer restait
  // masqué (plus rien de générable), et « Supprimer » effaçait cinq éléments
  // qu'on ne voyait plus. Un effet plutôt qu'un appel dans chaque gestionnaire :
  // il y a huit points d'entrée, et il en viendra d'autres.
  useEffect(() => {
    setSelectedIds((prev) => (prev.size ? new Set() : prev));
    setDeleteArmed(false);
  }, [section, assetView]);
  // Sections outil : import d'une image puis retouche
  const isTool = ["upscale", "erase", "removebg", "webp"].includes(section);
  // On n'expose que les générations abouties : une image en attente ou en
  // échec n'a rien à faire dans une bibliothèque
  const doneItems = useMemo(
    () => items.filter((it) => it.state === "success" && it.urls?.[0]),
    [items]
  );

  const assetItems = useMemo(() => {
    let list = doneItems;
    if (assetView === "fav") list = list.filter((it) => metaOf(it.id).fav);
    else if (["image", "video", "static"].includes(assetView))
      list = list.filter((it) => it.type === assetView);
    else if (assetView !== "all")
      list = list.filter((it) => metaOf(it.id).folders.includes(assetView));

    const q = assetSearch.trim().toLowerCase();
    if (q) list = list.filter((it) => (it.prompt || "").toLowerCase().includes(q));
    return list;
  }, [doneItems, assetView, assetSearch, metaOf]);

  const assetGroups = useMemo(() => groupByDay(assetItems), [assetItems]);

  // Y a-t-il réellement une grille d'images à l'écran ? La densité de grille
  // (glissière colonnes) n'a pas de sens pour la liste voix/musique : ce ne
  // sont pas des vignettes carrées.
  const hasGrid = isAssets
    ? assetItems.length > 0
    : !isTool && !isAudioSection && visibleItems.length > 0;

  const counts = useMemo(() => {
    const c = { all: doneItems.length, fav: 0, image: 0, video: 0, static: 0 };
    const byFolder = {};
    for (const it of doneItems) {
      const m = metaOf(it.id);
      if (m.fav) c.fav++;
      if (c[it.type] !== undefined) c[it.type]++;
      for (const f of m.folders) byFolder[f] = (byFolder[f] || 0) + 1;
    }
    return { ...c, byFolder };
  }, [doneItems, metaOf]);

  const assetViewLabel =
    assetView === "all"
      ? "Tous les assets"
      : assetView === "fav"
      ? "Favoris"
      : assetView === "image"
      ? "Images"
      : assetView === "video"
      ? "Vidéos"
      : assetView === "static"
      ? "Statics"
      : folders.find((f) => f.id === assetView)?.name || "Dossier";
  const creditFraction = creditsMax > 0 && credits != null ? credits / creditsMax : 0;
  // Alerte visuelle sous 15 % du plafond observé, ou à sec
  const creditsLow = credits != null && (credits === 0 || (creditsMax > 0 && creditFraction < 0.15));

  const models = applyModelOrder(isImage ? IMAGE_MODELS : VIDEO_MODELS, modelOrder[section]);
  const currentRatio = isImage ? imgRatio : vidRatio;

  // Préréglages e-commerce : remplit le prompt et cale le format sur celui que
  // la plateforme visée attend. On garde le prompt éditable — c'est un point de
  // départ, pas un carcan : le nom du produit reste à préciser à la main.
  const applyPreset = useCallback(
    (preset) => {
      const modelObj = IMAGE_MODELS.find((m) => m.id === imgModel) || IMAGE_MODELS[0];
      setPrompt(buildPrompt(preset, defaultValues(preset)));

      // Le premier format conseillé, traduit en un ratio que CE modèle accepte.
      const format = preset.formatsConseilles?.[0];
      if (format) {
        const ratio = resolveAspectRatio(modelObj, format);
        if (ratio && modelObj.aspectRatios?.includes(ratio)) setImgRatio(ratio);
      }
      setOpenMenu(null);
      promptRef.current?.focus();
    },
    [imgModel]
  );

  /* ----- Annonces vocales ----- */

  // Un lecteur d'écran ne « voit » pas une carte qui passe de « en cours » à
  // « prête » : on lui dit. Une seule région pour tout l'écran, sinon chaque
  // carte annoncerait son propre changement.
  const pendingCount = useMemo(
    () => items.filter((it) => PENDING_STATES.includes(it.state)).length,
    [items]
  );
  const prevPendingRef = useRef(0);

  useEffect(() => {
    const prev = prevPendingRef.current;
    prevPendingRef.current = pendingCount;
    if (pendingCount > prev) {
      setLiveMsg(`${pendingCount} génération${pendingCount > 1 ? "s" : ""} en cours`);
    } else if (pendingCount === 0 && prev > 0) {
      setLiveMsg("Génération terminée.");
    }
  }, [pendingCount]);

  /* ----- Raccourcis clavier ----- */

  // Listes lues par le gestionnaire clavier. Passer par des refs évite de
  // ré-enregistrer l'écouteur à chaque relevé du sondage (toutes les 4 s).
  const navListRef = useRef([]);
  navListRef.current = isAssets ? assetItems : visibleItems;

  // Position du média ouvert dans la liste : donne un repère et signale du
  // même coup que les flèches naviguent.
  const lbList = navListRef.current.filter((it) => it.urls?.[0]);
  const lbIndex = lightbox ? lbList.findIndex((x) => x.id === lightbox.id) : -1;

  // Même déplacement que les flèches du clavier, partagé avec les boutons
  // ‹ › : sans repère visuel, personne ne devine que le clavier navigue.
  const stepLightbox = useCallback(
    (step) => {
      const list = navListRef.current.filter((it) => it.urls?.[0]);
      const i = list.findIndex((x) => x.id === lightbox?.id);
      if (i === -1) return;
      openLightbox(list[(i + step + list.length) % list.length]);
    },
    [lightbox, openLightbox]
  );

  useEffect(() => {
    const onKey = (e) => {
      const typing = isTypingTarget(e.target);
      const mod = e.metaKey || e.ctrlKey;

      // --- Échap : ferme une seule couche par pression, de la plus haute à la
      // plus basse. Depuis un champ de saisie, la première pression ne fait
      // qu'en sortir : fermer une modale sous les doigts ferait perdre ce qui
      // vient d'être tapé.
      if (e.key === "Escape") {
        if (typing) {
          e.target.blur();
          return;
        }
        if (lightbox) return setLightbox(null);
        if (eraser) return setEraser(null);
        if (authModal) {
          closeAuth();
          return;
        }
        if (openMenu) return setOpenMenu(null);
        if (cardMenuId) {
          setCardMenuId(null);
          setCardMenuFolders(false);
          setCardMenuUpscale(false);
          return;
        }
        if (folderPickerOpen) {
          setFolderPickerOpen(false);
          setPickerNewName(null);
          return;
        }
        if (accountOpen) return setAccountOpen(false);
        if (imageMenuOpen) return setImageMenuOpen(false);
        if (selectedIds.size > 0) clearSelection();
        return;
      }

      // --- Cmd/Ctrl + Entrée : lance la génération, y compris depuis le champ
      // de prompt (d'où l'absence de garde sur `typing`). Entrée seule reste
      // un retour à la ligne : les prompts font souvent plusieurs lignes.
      if (mod && e.key === "Enter") {
        if (isAssets || isTool || lightbox || eraser || authModal || accountOpen) return;
        e.preventDefault();
        if (section === "statics") generateStatics();
        else if (isAudioSection) generateAudio();
        else generate();
        return;
      }

      // --- Visionneuse : flèches gauche/droite d'un média à l'autre
      if (lightbox && (e.key === "ArrowLeft" || e.key === "ArrowRight") && !typing) {
        e.preventDefault();
        stepLightbox(e.key === "ArrowRight" ? 1 : -1);
        return;
      }

      if (typing || lightbox || eraser || authModal) return;

      // --- Cmd/Ctrl + A : tout sélectionner dans la grille affichée (et tout
      // désélectionner si c'était déjà le cas)
      if (mod && (e.key === "a" || e.key === "A") && hasGrid) {
        e.preventDefault();
        const ids = navListRef.current
          .filter((it) => it.state === "success" && it.urls?.[0])
          .map((it) => it.id);
        if (!ids.length) return;
        const allSel = ids.every((id) => selectedIds.has(id));
        setSelectedIds(allSel ? new Set() : new Set(ids));
        return;
      }

      // --- Suppr / Retour arrière : supprime la sélection. Le premier appui
      // arme le bouton de la barre, le second confirme.
      if ((e.key === "Delete" || e.key === "Backspace") && selectedIds.size > 0) {
        e.preventDefault();
        deleteSelected();
        return;
      }

      // --- « / » : retour au champ de prompt sans quitter le clavier
      if (e.key === "/" && !isAssets && !isTool && !mod) {
        e.preventDefault();
        promptRef.current?.focus();
      }
    };

    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [
    lightbox, eraser, authModal, openMenu, cardMenuId, folderPickerOpen,
    accountOpen, imageMenuOpen, selectedIds, isAssets, isTool, hasGrid,
    section, isAudioSection, generate, generateAudio, generateStatics,
    deleteSelected, stepLightbox, closeAuth,
  ]);

  return (
    <div className="app">
      {/* ----- Navbar top ----- */}
      <header className="topnav">
        <div className="topnav-left">
          <span className="app-brand">
            <span className="app-logo studio">
              {/* Planche contact : quatre vignettes, même marque que le favicon */}
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <rect x="5.5" y="4" width="5.5" height="7.5" rx="1.3" />
                <rect x="13" y="4" width="5.5" height="7.5" rx="1.3" />
                <rect x="5.5" y="12.5" width="5.5" height="7.5" rx="1.3" />
                <rect x="13" y="12.5" width="5.5" height="7.5" rx="1.3" />
              </svg>
            </span>
            <span className="app-brand-name">Planche</span>
          </span>
          <nav className="topnav-links">
            {/* « Image » regroupe la génération et les outils de retouche */}
            <div
              className="nav-drop"
              onMouseEnter={openImageMenu}
              onMouseLeave={closeImageMenuSoon}
              // Le menu ne s'ouvrait qu'au survol : au clavier, les outils
              // étaient inatteignables. Le focus ouvre, la sortie de focus
              // referme (avec le même délai que la souris, pour laisser le
              // temps au focus d'atteindre l'entrée suivante).
              onFocus={openImageMenu}
              onBlur={closeImageMenuSoon}
            >
              <button
                className={`nav-link ${IMAGE_TOOLS.some((t) => t.key === section) ? "active" : ""}`}
                onClick={() => {
                  setSection("image");
                  // Sans hover (mobile/tactile), ce menu était impossible à
                  // ouvrir : rien ne déclenchait jamais onMouseEnter. Le tap
                  // force l'ouverture ; il ne la ferme jamais lui-même, pour
                  // ne pas faire clignoter le menu déjà ouvert par survol sur
                  // desktop. La fermeture passe par le clic extérieur
                  // (ci-dessous) ou la sortie de survol/focus.
                  setImageMenuOpen(true);
                }}
                aria-haspopup="menu"
                aria-expanded={imageMenuOpen}
                aria-current={section === "image" ? "page" : undefined}
              >
                Image
              </button>
              {imageMenuOpen && (
                <div className="nav-menu" role="menu" aria-label="Outils image">
                  <div className="nav-menu-head">Outils</div>
                  {IMAGE_TOOLS.map((t) => (
                    <button
                      key={t.key}
                      role="menuitem"
                      className={`nav-menu-item ${section === t.key ? "active" : ""}`}
                      onClick={() => {
                        setSection(t.key);
                        setImageMenuOpen(false);
                      }}
                    >
                      <span className="nav-menu-icon">{t.icon}</span>
                      <span className="nav-menu-text">
                        <span className="nav-menu-name">{t.name}</span>
                        <span className="nav-menu-desc">{t.desc}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button
              className={`nav-link ${section === "video" ? "active" : ""}`}
              onClick={() => setSection("video")}
              aria-current={section === "video" ? "page" : undefined}
            >
              Vidéo
            </button>
            <button
              className={`nav-link ${section === "speech" ? "active" : ""}`}
              onClick={() => setSection("speech")}
              aria-current={section === "speech" ? "page" : undefined}
            >
              Voix
            </button>
            <button
              className={`nav-link ${section === "music" ? "active" : ""}`}
              onClick={() => setSection("music")}
              aria-current={section === "music" ? "page" : undefined}
            >
              Musique
            </button>
            <button
              className={`nav-link ${section === "statics" ? "active" : ""}`}
              onClick={() => setSection("statics")}
              aria-current={section === "statics" ? "page" : undefined}
            >
              Statics
            </button>
            <button
              className={`nav-link ${isBulk ? "active" : ""}`}
              onClick={() => setSection("bulk")}
              aria-current={isBulk ? "page" : undefined}
              title="Section en construction"
            >
              Images en masse
              {!bulkUnlocked && (
                <span className="nav-wip" title="En construction" aria-label="En construction">
                  <IconLock />
                </span>
              )}
            </button>
            <button
              className={`nav-link ${isWorkflows ? "active" : ""}`}
              onClick={() => setSection("workflows")}
              aria-current={isWorkflows ? "page" : undefined}
              title="Section en test"
            >
              Workflows
              {!workflowsUnlocked && (
                <span className="nav-wip" title="En test" aria-label="En test">
                  <IconLock />
                </span>
              )}
            </button>
          </nav>
        </div>

        <div className="topnav-right">
          {/* À l'écart des autres onglets, près du compte — comme "Assets"
              chez Higgsfield */}
          <button
            className={`dossiers-link ${isAssets ? "active" : ""}`}
            onClick={() => setSection("assets")}
            aria-current={isAssets ? "page" : undefined}
          >
            <IconFolder />
            Dossiers
          </button>
          {/* Un seul ref englobant les deux boutons ET le panneau : le clic
              extérieur (mousedown, voir plus bas) ne doit se déclencher QUE
              hors de ce bloc. Avec le ref posé uniquement sur le panneau,
              rouvrir en cliquant l'avatar déclenchait DEUX bascules dans le
              même geste — le mousedown fermait déjà le menu (l'avatar est
              hors du panneau donc vu comme « extérieur »), puis le clic sur
              le même bouton le rouvrait aussitôt. Résultat : le clic pour
              fermer semblait ne rien faire. */}
          <div className="account-widget" ref={accountRef}>
            <button
              className="credits-chip"
              onClick={() => setAccountOpen((v) => !v)}
              title="Crédits kie.ai restants"
              aria-haspopup="dialog"
              aria-expanded={accountOpen}
              aria-label={
                credits != null
                  ? `${credits} crédits kie.ai restants — ouvrir le compte`
                  : "Crédits kie.ai indisponibles — ouvrir le compte"
              }
            >
              <CreditRing fraction={creditFraction} />
              <span className="credits-num">
                {credits != null ? credits.toLocaleString("fr-FR") : "—"}
              </span>
            </button>
            <button
              className="avatar"
              onClick={() => setAccountOpen((v) => !v)}
              aria-haspopup="dialog"
              aria-expanded={accountOpen}
              aria-label="Compte et réglages"
            >
              {user ? user.email.charAt(0).toUpperCase() : "M"}
            </button>

            {accountOpen && (
              <div
                className="account-menu"
                role="dialog"
                aria-label="Compte et réglages"
              >
              {/* Identité */}
              <div className="acc-head">
                <span className="acc-avatar">
                  {user ? user.email.charAt(0).toUpperCase() : "M"}
                </span>
                <div className="acc-id">
                  <div className="acc-name">{user ? user.email : "Mon studio"}</div>
                  <div className="acc-sub">
                    {user
                      ? syncing
                        ? "Synchronisation…"
                        : "Synchro active"
                      : "Données sur cet appareil"}
                  </div>
                </div>
                <span className={`acc-plan ${user ? "sync" : ""}`}>
                  {user ? "Cloud" : "Local"}
                </span>
              </div>

              {/* Crédits */}
              <div
                className={`acc-credits ${
                  credits == null ? "muted" : creditsLow ? "low" : ""
                }`}
              >
                <div className="acc-credits-top">
                  <span className="acc-credits-label">Crédits kie.ai</span>
                  {creditsMax > 0 && credits != null && (
                    <span className="acc-credits-pct">
                      {Math.round(creditFraction * 100)}%
                    </span>
                  )}
                </div>
                {credits != null ? (
                  <>
                    <div className="acc-credits-num">
                      {credits.toLocaleString("fr-FR")}
                      <em>restants</em>
                    </div>
                    <div className="acc-bar">
                      <span style={{ width: `${Math.max(2, creditFraction * 100)}%` }} />
                    </div>
                  </>
                ) : (
                  <div className="acc-credits-empty">
                    {creditsError || "Ajoute ta clé API pour voir tes crédits."}
                  </div>
                )}
                {credits != null && creditsError && (
                  <div className="acc-alert">{creditsError}</div>
                )}
              </div>

              {/* Crédits Grsai — seulement si une clé est renseignée */}
              {grsaiKey && (
                <div className={`acc-credits ${grsaiCredits == null ? "muted" : ""}`}>
                  <div className="acc-credits-top">
                    <span className="acc-credits-label">Crédits Grsai</span>
                  </div>
                  {grsaiCredits != null && grsaiCredits >= 0 ? (
                    <>
                      <div className="acc-credits-num">
                        {grsaiCredits.toLocaleString("fr-FR")}
                        <em>restants</em>
                      </div>
                      {/* 1 200 crédits = 1 image Nano Banana 2 (¥0,06) chez Grsai. */}
                      <div className="acc-credits-empty">
                        ≈ {Math.floor(grsaiCredits / 1200).toLocaleString("fr-FR")} images Nano Banana 2
                      </div>
                      {/* Ce que Grsai renvoie pour CETTE clé. Une clé « illimitée »
                          peut afficher 0 alors que le compte a du solde (il se lit
                          alors sur grsai.ai, pas via la clé) — on montre la réponse
                          brute pour ne pas deviner. */}
                      {grsaiCredits === 0 && (
                        <div className="acc-hint">
                          Grsai renvoie 0 pour cette clé. Si elle est « illimitée », elle puise dans
                          le solde de ton compte, visible sur grsai.ai. Réponse brute :{" "}
                          <code>{JSON.stringify(grsaiRaw)}</code>
                        </div>
                      )}
                    </>
                  ) : grsaiCredits === -1 ? (
                    <div className="acc-credits-empty">
                      Clé valide — solde illisible. Réponse brute : <code>{JSON.stringify(grsaiRaw)}</code>
                    </div>
                  ) : (
                    <div className="acc-credits-empty">{grsaiCreditsError || "Vérification de la clé…"}</div>
                  )}
                </div>
              )}

              {/* Compte cloud */}
              {!user && isSupabaseConfigured() && (
                <div className="acc-upsell">
                  <div className="acc-upsell-text">
                    Synchronise ton historique, ta clé API et ta bibliothèque sur
                    tous tes appareils.
                  </div>
                  <div className="acc-upsell-btns">
                    <button
                      className="acc-btn primary"
                      onClick={() => {
                        setAuthModal("register");
                        setAuthError("");
                        setAccountOpen(false);
                      }}
                    >
                      Créer un compte
                    </button>
                    <button
                      className="acc-btn"
                      onClick={() => {
                        setAuthModal("login");
                        setAuthError("");
                        setAccountOpen(false);
                      }}
                    >
                      Se connecter
                    </button>
                  </div>
                </div>
              )}

              {/* Archivage : le seul cas où l'utilisateur doit agir, c'est le
                  SQL non exécuté. Silencieux le reste du temps. */}
              {archiveNotice && (
                <div className="acc-group">
                  <div className="acc-group-title">
                    Archivage
                    <span className="acc-chip warn">Inactif</span>
                  </div>
                  <div className="acc-notice">{archiveNotice}</div>
                </div>
              )}

              {/* Clé API */}
              <div className="acc-group">
                <div className="acc-group-title">
                  <IconKey />
                  Clé API kie.ai
                  {apiKey && !creditsError && credits != null && (
                    <span className="acc-chip ok">Valide</span>
                  )}
                  {!apiKey && <span className="acc-chip warn">Manquante</span>}
                </div>
                <div className="key-row">
                  <input
                    className="text-input"
                    type="password"
                    placeholder="Colle ta clé API…"
                    aria-label="Clé API kie.ai"
                    value={keyDraft}
                    onChange={(e) => setKeyDraft(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && saveKey()}
                  />
                  <button className="key-save" onClick={saveKey} aria-label="Enregistrer la clé API">
                    OK
                  </button>
                </div>
                {keySyncError && (
                  <div className="acc-notice" role="alert">
                    Enregistrée sur cet appareil, mais pas sur ton compte —
                    le MCP ne pourra pas la lire. Réessaie.
                  </div>
                )}
              </div>

              {/* Clé webhook — propre à CHAQUE compte kie.ai, jamais partagée
                  entre utilisateurs Planche (voir supabase-schema.sql).
                  Optionnelle : sans elle, la sécurité des webhooks de
                  Workflows retombe sur la seule correspondance de taskId. */}
              <div className="acc-group">
                <div className="acc-group-title">
                  <IconLock />
                  Clé webhook kie.ai
                  <span className="acc-chip info">Optionnel</span>
                </div>
                <p className="acc-hint">
                  Sécurise les rappels kie.ai des Workflows. Génère-la sur{" "}
                  <a href="https://kie.ai/api-key" target="_blank" rel="noreferrer">
                    kie.ai → Settings → Webhook
                  </a>
                  .
                </p>
                <div className="key-row">
                  <input
                    className="text-input"
                    type="password"
                    placeholder="Colle ta clé webhook…"
                    aria-label="Clé webhook kie.ai"
                    value={webhookKeyDraft}
                    onChange={(e) => setWebhookKeyDraft(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && saveWebhookKey()}
                  />
                  <button className="key-save" onClick={saveWebhookKey} aria-label="Enregistrer la clé webhook">
                    OK
                  </button>
                </div>
                {webhookKeySyncError && (
                  <div className="acc-notice" role="alert">
                    Enregistrée sur cet appareil, mais pas sur ton compte —
                    les webhooks de Workflows ne pourront pas la lire. Réessaie.
                  </div>
                )}
              </div>

              {/* Clé Grsai — second fournisseur d'images, moins cher que kie.ai
                  sur la famille Nano Banana. Optionnelle : sans elle, seuls les
                  modèles kie.ai fonctionnent (les « · Grsai » répondent par un
                  message clair). Propre à chaque compte, jamais partagée. */}
              <div className="acc-group">
                <div className="acc-group-title">
                  <IconKey />
                  Clé API Grsai
                  {grsaiKey && grsaiCredits != null && <span className="acc-chip ok">Valide</span>}
                  {grsaiKey && grsaiCreditsError && grsaiCredits == null && (
                    <span className="acc-chip warn">{grsaiCreditsError.includes("invalide") ? "Invalide" : "Erreur"}</span>
                  )}
                  {!grsaiKey && <span className="acc-chip info">Optionnel</span>}
                </div>
                <p className="acc-hint">
                  Pour les modèles « · Grsai » (Nano Banana bien moins cher). Crée-la sur{" "}
                  <a href="https://grsai.ai/dashboard/api-keys" target="_blank" rel="noreferrer">
                    grsai.ai → API Key
                  </a>
                  .
                </p>
                <div className="key-row">
                  <input
                    className="text-input"
                    type="password"
                    placeholder="Colle ta clé Grsai…"
                    aria-label="Clé API Grsai"
                    value={grsaiKeyDraft}
                    onChange={(e) => setGrsaiKeyDraft(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && saveGrsaiKey()}
                  />
                  <button className="key-save" onClick={saveGrsaiKey} aria-label="Enregistrer la clé Grsai">
                    OK
                  </button>
                </div>
                {grsaiKeySyncError && (
                  <div className="acc-notice" role="alert">
                    Enregistrée sur cet appareil, mais pas sur ton compte — elle ne
                    suivra pas sur tes autres appareils. Réessaie.
                  </div>
                )}
              </div>

              {/* Réglages */}
              <div className="acc-group">
                <div className="acc-group-title">
                  <IconDownloadS />
                  Téléchargements
                </div>
                <button
                  className="setting-row"
                  onClick={toggleWebp}
                  role="switch"
                  aria-checked={webpDownload}
                >
                  <span className="setting-text">
                    <span className="setting-name">Tout télécharger en WebP</span>
                    <span className="setting-desc">
                      Convertit les images. Les vidéos restent en MP4.
                    </span>
                  </span>
                  <span className={`setting-switch ${webpDownload ? "on" : ""}`}>
                    <span className="setting-knob" />
                  </span>
                </button>
              </div>

              {/* Connecteurs MCP — repliés par défaut */}
              {user && (
                <div className="acc-group">
                  <button
                    className="acc-row"
                    onClick={() => setMcpOpen((v) => !v)}
                    aria-expanded={mcpOpen}
                  >
                    <IconPlug />
                    <span className="acc-row-text">Connecter à Claude</span>
                    <IconChevron open={mcpOpen} />
                  </button>
                  {mcpOpen && (
                    <div className="acc-expand">
                      {mcpToken ? (
                        <>
                          {/* Ajouter un connecteur personnalisé sur claude.ai
                              (l'app web, celle que presque tout le monde
                              utilise) ne propose PAS de champ pour un en-tête
                              personnalisé — c'est réservé, en bêta, aux
                              administrateurs d'organisation. Un compte
                              personnel ne peut coller qu'une URL. Le jeton
                              est donc dans le chemin de CETTE adresse : c'est
                              la seule façon qui marche pour la plupart des
                              gens quand ils cliquent sur « Ajouter un
                              connecteur ». */}
                          <span className="mcp-hint">
                            Colle cette adresse dans « Ajouter un connecteur »
                            sur claude.ai. Rien d&apos;autre à régler. Clique pour
                            copier.
                          </span>
                          <input
                            className="mcp-token-input"
                            readOnly
                            aria-label="Adresse du connecteur MCP"
                            value={`${
                              typeof window !== "undefined" ? window.location.origin : ""
                            }/api/mcp/${mcpToken}`}
                            onClick={(e) => {
                              e.target.select();
                              navigator.clipboard.writeText(e.target.value);
                            }}
                          />
                          <span className="mcp-hint mcp-hint-secondary">
                            Sur Claude Code ou Claude Desktop, tu peux aussi
                            passer par un en-tête plutôt que par l&apos;URL :
                          </span>
                          <input
                            className="mcp-token-input"
                            readOnly
                            aria-label="Adresse du connecteur MCP, sans jeton"
                            value={`${
                              typeof window !== "undefined" ? window.location.origin : ""
                            }/api/mcp`}
                            onClick={(e) => {
                              e.target.select();
                              navigator.clipboard.writeText(e.target.value);
                            }}
                          />
                          <input
                            className="mcp-token-input"
                            readOnly
                            aria-label="En-tête d'autorisation MCP"
                            value={`Authorization: Bearer ${mcpToken}`}
                            onClick={(e) => {
                              e.target.select();
                              navigator.clipboard.writeText(e.target.value);
                            }}
                          />
                        </>
                      ) : (
                        <button
                          className="acc-btn"
                          onClick={generateMcpToken}
                          disabled={mcpLoading}
                        >
                          {mcpLoading ? "Génération…" : "Générer un token MCP"}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
              {user && (
                <div className="acc-group">
                  <button
                    className="acc-row"
                    onClick={() => setChatgptMcpOpen((v) => !v)}
                    aria-expanded={chatgptMcpOpen}
                  >
                    <IconPlug />
                    <span className="acc-row-text">Connecter à ChatGPT</span>
                    <IconChevron open={chatgptMcpOpen} />
                  </button>
                  {chatgptMcpOpen && (
                    <div className="acc-expand">
                      {mcpToken ? (
                        <>
                          <span className="mcp-hint">
                            Dans ChatGPT, ajoute un serveur MCP « Streamable
                            HTTP », puis colle cette adresse. Clique pour copier.
                          </span>
                          <input
                            className="mcp-token-input"
                            readOnly
                            aria-label="Adresse du serveur MCP ChatGPT"
                            value={`${
                              typeof window !== "undefined" ? window.location.origin : ""
                            }/api/mcp/${mcpToken}`}
                            onClick={(e) => {
                              e.target.select();
                              navigator.clipboard.writeText(e.target.value);
                            }}
                          />
                          <span className="mcp-hint mcp-hint-secondary">
                            Configuration manuelle Codex : utilise seulement
                            <code>url</code>. N&apos;ajoute pas de champ
                            <code>transport</code>.
                          </span>
                          <textarea
                            className="mcp-token-input"
                            readOnly
                            aria-label="Configuration Codex MCP"
                            value={`[mcp_servers.sano_generation_tools]\nurl = "${
                              typeof window !== "undefined" ? window.location.origin : ""
                            }/api/mcp/${mcpToken}"`}
                            onClick={(e) => {
                              e.target.select();
                              navigator.clipboard.writeText(e.target.value);
                            }}
                          />
                        </>
                      ) : (
                        <button
                          className="acc-btn"
                          onClick={generateMcpToken}
                          disabled={mcpLoading}
                        >
                          {mcpLoading ? "Génération…" : "Générer un token MCP"}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
              {/* API REST — même jeton que le MCP, pour n8n, Make, scripts… */}
              {user && (
                <div className="acc-group">
                  <button
                    className="acc-row"
                    onClick={() => setApiOpen((v) => !v)}
                    aria-expanded={apiOpen}
                  >
                    <IconPlug />
                    <span className="acc-row-text">API REST</span>
                    <IconChevron open={apiOpen} />
                  </button>
                  {apiOpen && (
                    <div className="acc-expand">
                      {mcpToken ? (
                        <>
                          <span className="mcp-hint">
                            Pour n8n, Make ou tes scripts : même jeton que le
                            MCP, envoyé en en-tête. La liste des routes est sur
                            l&apos;adresse de base. Clique pour copier.
                          </span>
                          <input
                            className="mcp-token-input"
                            readOnly
                            aria-label="Adresse de base de l'API REST"
                            value={`${
                              typeof window !== "undefined" ? window.location.origin : ""
                            }/api/v1`}
                            onClick={(e) => {
                              e.target.select();
                              navigator.clipboard.writeText(e.target.value);
                            }}
                          />
                          <input
                            className="mcp-token-input"
                            readOnly
                            aria-label="En-tête d'autorisation de l'API REST"
                            value={`Authorization: Bearer ${mcpToken}`}
                            onClick={(e) => {
                              e.target.select();
                              navigator.clipboard.writeText(e.target.value);
                            }}
                          />
                        </>
                      ) : (
                        <button
                          className="acc-btn"
                          onClick={generateMcpToken}
                          disabled={mcpLoading}
                        >
                          {mcpLoading ? "Génération…" : "Générer un token"}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Liens */}
              <div className="acc-group last">
                <a
                  className="acc-row"
                  href="https://kie.ai/api-key"
                  target="_blank"
                  rel="noreferrer"
                >
                  <IconExternal />
                  <span className="acc-row-text">Obtenir une clé sur kie.ai</span>
                </a>
                {user && (
                  <button className="acc-row danger" onClick={handleLogout}>
                    <IconLogout />
                    <span className="acc-row-text">Se déconnecter</span>
                  </button>
                )}
              </div>
            </div>
          )}
          </div>
        </div>
      </header>

      {/* Densité de grille : n'a de sens que s'il y a une grille à régler */}
      {hasGrid && (
      <div className="subbar">
        <div className="grid-zoom" title="Images par ligne">
          <input
            type="range"
            min="0"
            max={COLUMN_STEPS.length - 1}
            step="1"
            value={colStep}
            aria-label="Images par ligne"
            aria-valuetext={`${columns} images par ligne`}
            onChange={(e) => setColStep(Number(e.target.value))}
          />
        </div>
      </div>
      )}

      {/* Annonces d'état pour les lecteurs d'écran (invisible à l'écran) */}
      <div role="status" aria-live="polite" className="sr-only">
        {liveMsg}
      </div>

      {/* ----- Galerie plein écran ----- */}
      <main className={`canvas ${isAssets ? "canvas-assets" : ""} ${isTool ? "canvas-tool" : ""} ${isWorkflows && workflowsUnlocked ? "canvas-workflows" : ""}`}>
        {isBulk && bulkUnlocked ? (
          // Section déverrouillée mais pas encore construite : sans cette
          // branche, le rendu retombait sur l'écran vidéo par défaut — l'onglet
          // « Images en masse » proposait de créer une vidéo.
          <div className="wip-gate">
            <div className="wip-badge">
              <IconLock />
              Chantier en cours
            </div>
            <h2>Images en masse</h2>
            <p>
              Les briques sont prêtes : bibliothèque produits, carrousel à
              7&nbsp;slides modulables, direction artistique, apprentissage d&apos;un
              style à partir d&apos;une image. Les écrans arrivent.
            </p>
          </div>
        ) : isBulk ? (
          <div className="wip-gate">
            <div className="wip-badge">
              <IconLock />
              En construction
            </div>
            <h2>Images en masse</h2>
            <p>
              Cette section n'est pas terminée. Elle se débloque avec un code,
              réservé au compte propriétaire.
            </p>
            {/* L'état de connexion est affiché sans détour : le serveur renvoie
                volontairement le même « Code incorrect » pour un mauvais code et
                pour un compte non autorisé — ne pas distinguer les deux protège
                le code, mais laisserait le propriétaire deviner pourquoi ça
                échoue. Autant lui dire ce qui est vérifiable côté client. */}
            <p className="wip-who">
              {user ? (
                <>Connecté en tant que <strong>{user.email}</strong></>
              ) : (
                <>
                  Tu n&apos;es pas connecté — le code seul ne suffit pas.
                  Connecte-toi d&apos;abord via l&apos;avatar en haut à droite.
                </>
              )}
            </p>
            <div className="wip-form">
              <input
                className="auth-input"
                type="text"
                inputMode="numeric"
                maxLength={8}
                placeholder="Code"
                aria-label="Code d'accès"
                value={bulkCode}
                onChange={(e) => setBulkCode(e.target.value.replace(/\D/g, ""))}
                onKeyDown={(e) => e.key === "Enter" && unlockBulk()}
                autoFocus
              />
              <button
                className="auth-submit"
                onClick={unlockBulk}
                disabled={bulkLoading || !bulkCode.trim()}
                aria-busy={bulkLoading}
              >
                {bulkLoading ? "Vérification…" : "Entrer"}
              </button>
            </div>
            {bulkError && (
              <div className="auth-error" role="alert">
                {bulkError}
              </div>
            )}
          </div>
        ) : isWorkflows && !workflowsUnlocked ? (
          <div className="wip-gate">
            <div className="wip-badge">
              <IconLock />
              En test
            </div>
            <h2>Workflows</h2>
            <p>
              Cette section est encore en test. Elle se débloque avec un code,
              réservé au compte propriétaire.
            </p>
            <p className="wip-who">
              {user ? (
                <>Connecté en tant que <strong>{user.email}</strong></>
              ) : (
                <>
                  Tu n&apos;es pas connecté — le code seul ne suffit pas.
                  Connecte-toi d&apos;abord via l&apos;avatar en haut à droite.
                </>
              )}
            </p>
            <div className="wip-form">
              <input
                className="auth-input"
                type="text"
                inputMode="numeric"
                maxLength={8}
                placeholder="Code"
                aria-label="Code d'accès"
                value={workflowsCode}
                onChange={(e) => setWorkflowsCode(e.target.value.replace(/\D/g, ""))}
                onKeyDown={(e) => e.key === "Enter" && unlockWorkflows()}
                autoFocus
              />
              <button
                className="auth-submit"
                onClick={unlockWorkflows}
                disabled={workflowsLoading || !workflowsCode.trim()}
                aria-busy={workflowsLoading}
              >
                {workflowsLoading ? "Vérification…" : "Entrer"}
              </button>
            </div>
            {workflowsError && (
              <div className="auth-error" role="alert">
                {workflowsError}
              </div>
            )}
          </div>
        ) : isWorkflows ? (
          <PanneauSafe>
            <WorkflowCanvas
              user={user}
              authHeaders={authHeaders}
              folders={folders}
              createFolder={createFolder}
              addToFolder={addToFolder}
              workflows={workflows}
              saveWorkflow={saveWorkflow}
              deleteWorkflow={deleteWorkflow}
              modelOrder={modelOrder}
              setModelOrderList={setModelOrderList}
              toggleFav={toggleFav}
              metaOf={metaOf}
            />
          </PanneauSafe>
        ) : isTool ? (
          <PanneauSafe>
          <ToolSection
            toolKey={section}
            tool={tool}
            setTool={setTool}
            busy={toolBusy}
            upscaleFactor={upscaleFactor}
            setUpscaleFactor={setUpscaleFactor}
            // Aperçu local immédiat : l'envoi vers kie.ai n'a lieu qu'au
            // lancement de la retouche, pour ne pas dépendre du réseau (ni
            // d'une clé API) juste pour regarder son image
            onPick={(file) => {
              setError("");
              setTool({ file, url: URL.createObjectURL(file), name: file.name || "image" });
            }}
            onRun={async (maskDataUrl, tPrompt) => {
              if (!tool) return;
              setToolBusy(true);
              try {
                const sourceUrl = await uploadBlob(tool.file, tool.name);
                let maskUrl;
                if (section === "erase") {
                  maskUrl = await uploadBlob(maskDataUrl, "mask.png");
                }
                await runTransform(
                  { urls: [sourceUrl], prompt: tool.name, aspectRatio: "auto" },
                  section === "erase" ? "erase" : section === "upscale" ? "upscale" : "removebg",
                  { option: upscaleFactor, maskUrl, prompt: tPrompt }
                );
                // Le résultat arrive dans la galerie : on y bascule
                setTool(null);
                setSection("image");
              } catch (e) {
                setError(e.message || "Échec de la retouche.");
              }
              setToolBusy(false);
            }}
          />
          </PanneauSafe>
        ) : isAssets ? (
          <div className="assets">
            {/* ----- Colonne de gauche ----- */}
            <aside className="as-side">
              <div className="as-search">
                <IconSearch />
                <input
                  type="search"
                  placeholder="Rechercher un prompt…"
                  aria-label="Rechercher un prompt"
                  value={assetSearch}
                  onChange={(e) => setAssetSearch(e.target.value)}
                />
              </div>

              <button
                className={`as-nav ${assetView === "all" ? "active" : ""}`}
                onClick={() => setAssetView("all")}
                aria-current={assetView === "all" ? "true" : undefined}
              >
                <IconBox />
                <span className="as-nav-text">Tous les assets</span>
                <span className="as-nav-count">{counts.all}</span>
              </button>
              <button
                className={`as-nav ${assetView === "fav" ? "active" : ""}`}
                onClick={() => setAssetView("fav")}
                aria-current={assetView === "fav" ? "true" : undefined}
              >
                <IconHeart filled={false} />
                <span className="as-nav-text">Favoris</span>
                <span className="as-nav-count">{counts.fav}</span>
              </button>

              <div className="as-side-title">Type</div>
              {[
                ["image", "Images"],
                ["video", "Vidéos"],
                ["static", "Statics"],
              ].map(([k, label]) => (
                <button
                  key={k}
                  className={`as-nav ${assetView === k ? "active" : ""}`}
                  onClick={() => setAssetView(k)}
                  aria-current={assetView === k ? "true" : undefined}
                >
                  {k === "video" ? <IconFilm /> : k === "static" ? <IconLayers /> : <IconPicture />}
                  <span className="as-nav-text">{label}</span>
                  <span className="as-nav-count">{counts[k]}</span>
                </button>
              ))}

              <div className="as-side-title">
                Mes dossiers
                <button
                  className="as-add"
                  title="Nouveau dossier"
                  aria-label="Créer un dossier"
                  onClick={() => setNewFolderName("")}
                >
                  +
                </button>
              </div>

              {newFolderName !== null && (
                <input
                  className="as-folder-input"
                  autoFocus
                  aria-label="Nom du nouveau dossier"
                  placeholder="Nom du dossier…"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  onBlur={() => setNewFolderName(null)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      const id = createFolder(newFolderName);
                      setNewFolderName(null);
                      if (id) setAssetView(id);
                    } else if (e.key === "Escape") setNewFolderName(null);
                  }}
                />
              )}

              {folders.length === 0 && newFolderName === null ? (
                <div className="as-side-hint">
                  Crée un dossier pour ranger tes visuels par produit ou par campagne.
                </div>
              ) : (
                folders.map((f) =>
                  renamingId === f.id ? (
                    <input
                      key={f.id}
                      className="as-folder-input"
                      autoFocus
                      aria-label={`Renommer le dossier ${f.name}`}
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      onBlur={() => setRenamingId(null)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          renameFolder(f.id, renameValue);
                          setRenamingId(null);
                        } else if (e.key === "Escape") setRenamingId(null);
                      }}
                    />
                  ) : (
                    <div
                      key={f.id}
                      className={`as-nav as-folder ${assetView === f.id ? "active" : ""}`}
                      // Div et non bouton : la ligne contient déjà ses propres
                      // boutons (renommer / supprimer). On lui rend malgré tout
                      // le clavier, sinon les dossiers sont inaccessibles.
                      role="button"
                      tabIndex={0}
                      aria-current={assetView === f.id ? "true" : undefined}
                      onClick={() => setAssetView(f.id)}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return;
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setAssetView(f.id);
                        }
                      }}
                    >
                      <IconFolder />
                      <span className="as-nav-text">{f.name}</span>
                      {confirmDeleteId === f.id ? (
                        <span className="as-folder-confirm">
                          <button
                            className="yes"
                            title="Confirmer"
                            aria-label={`Confirmer la suppression du dossier ${f.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              deleteFolder(f.id);
                              setConfirmDeleteId(null);
                            }}
                          >
                            Supprimer
                          </button>
                          <button
                            title="Annuler"
                            aria-label="Annuler la suppression"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteId(null);
                            }}
                          >
                            ✕
                          </button>
                        </span>
                      ) : (
                        <>
                          <span className="as-nav-count">{counts.byFolder[f.id] || 0}</span>
                          <span className="as-folder-actions">
                            <button
                              title="Renommer"
                              aria-label={`Renommer le dossier ${f.name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setRenameValue(f.name);
                                setRenamingId(f.id);
                              }}
                            >
                              <IconPencil />
                            </button>
                            <button
                              title="Supprimer le dossier (les images sont conservées)"
                              aria-label={`Supprimer le dossier ${f.name} (les images sont conservées)`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setConfirmDeleteId(f.id);
                              }}
                            >
                              ✕
                            </button>
                          </span>
                        </>
                      )}
                    </div>
                  )
                )
              )}
            </aside>

            {/* ----- Grille ----- */}
            <section className="as-main">
              <div className="as-head">
                <h2>{assetViewLabel}</h2>
                <span className="as-head-count">
                  {assetItems.length} élément{assetItems.length > 1 ? "s" : ""}
                </span>
              </div>

              {assetItems.length === 0 ? (
                // Un état vide qui ne dit pas quoi faire ensuite est une
                // impasse : chaque cas propose son action.
                <div className="as-empty">
                  <IconBox />
                  <p>
                    {assetSearch
                      ? `Aucun résultat pour « ${assetSearch} » dans ${assetViewLabel.toLowerCase()}.`
                      : assetView === "fav"
                      ? "Aucun favori. Survole une image et clique sur le cœur pour la retrouver ici."
                      : folders.some((f) => f.id === assetView)
                      ? "Ce dossier est vide. Sélectionne des images dans la grille, puis « Ajouter à »."
                      : doneItems.length === 0
                      ? "Rien ici pour l'instant — tes générations réussies viendront s'y ranger."
                      : "Rien dans cette vue. Essaie « Tous les assets »."}
                  </p>
                  <div style={{ display: "flex", gap: 8 }}>
                    {assetSearch ? (
                      <button className="acc-btn" onClick={() => setAssetSearch("")}>
                        Effacer la recherche
                      </button>
                    ) : doneItems.length === 0 ? (
                      <button className="acc-btn primary" onClick={() => setSection("image")}>
                        Créer une image
                      </button>
                    ) : (
                      assetView !== "all" && (
                        <button className="acc-btn" onClick={() => setAssetView("all")}>
                          Voir tous les assets
                        </button>
                      )
                    )}
                  </div>
                </div>
              ) : (
                assetGroups.map((g) => {
                  const ids = g.items.map((i) => i.id);
                  const allSel = ids.every((id) => selectedIds.has(id));
                  return (
                    <div className="as-group" key={g.key}>
                      <div className="as-group-head">
                        <button
                          className={`as-check ${allSel ? "on" : ""}`}
                          title={allSel ? "Tout désélectionner" : "Tout sélectionner"}
                          aria-pressed={allSel}
                          aria-label={`${allSel ? "Désélectionner" : "Sélectionner"} les ${g.items.length} éléments du ${g.label}`}
                          onClick={() =>
                            setSelectedIds((prev) => {
                              const next = new Set(prev);
                              ids.forEach((id) => (allSel ? next.delete(id) : next.add(id)));
                              return next;
                            })
                          }
                        >
                          {allSel && <IconCheck />}
                        </button>
                        <span className="as-group-date">{g.label}</span>
                        <span className="as-group-count">{g.items.length}</span>
                      </div>
                      <div
                        className="as-grid"
                        style={{ "--cols": columns }}
                      >
                        {g.items.map((it) => {
                          const selected = selectedIds.has(it.id);
                          const fav = metaOf(it.id).fav;
                          return (
                            <div
                              className={`as-card ${selected ? "selected" : ""}`}
                              key={it.id}
                              role="button"
                              tabIndex={0}
                              aria-label={`Ouvrir : ${(it.prompt || "sans prompt").slice(0, 80)}`}
                              onClick={() => openLightbox(it)}
                              // Entrée/Espace ouvrent la vignette ; le test sur
                              // la cible évite de réagir aux touches destinées
                              // aux boutons posés par-dessus.
                              onKeyDown={(e) => {
                                if (e.target !== e.currentTarget) return;
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  openLightbox(it);
                                }
                              }}
                            >
                              {it.type === "video" ? (
                                <video
                                  src={displayUrls(it, signedUrls)[0]}
                                  muted
                                  loop
                                  playsInline
                                  autoPlay
                                />
                              ) : (
                                <img
                                  src={displayUrls(it, signedUrls)[0]}
                                  alt={it.prompt}
                                  loading="lazy"
                                />
                              )}
                              <button
                                className={`as-card-check ${selected ? "on" : ""}`}
                                title={selected ? "Désélectionner" : "Sélectionner"}
                                aria-pressed={selected}
                                aria-label={selected ? "Désélectionner" : "Sélectionner"}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleSelect(it.id);
                                }}
                              >
                                {selected && <IconCheck />}
                              </button>
                              <button
                                className={`as-card-fav ${fav ? "on" : ""}`}
                                title={fav ? "Retirer des favoris" : "Ajouter aux favoris"}
                                aria-pressed={fav}
                                aria-label={fav ? "Retirer des favoris" : "Ajouter aux favoris"}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleFav(it.id);
                                }}
                              >
                                <IconHeart filled={fav} />
                              </button>
                              {folders.some((f) => f.id === assetView) && (
                                <button
                                  className="as-card-out"
                                  title="Retirer du dossier"
                                  aria-label="Retirer du dossier"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    removeFromFolder([it.id], assetView);
                                  }}
                                >
                                  ✕
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })
              )}
            </section>
          </div>
        ) : (
          <>
        {section === "statics" && (
          <div className="lib-row">
            <div className="lib-block">
              <div className="lib-head">
                <span className="lib-title">Concepts</span>
                <span className="lib-count">{concepts.length}</span>
                <span className="lib-hint">tes statics de référence, n'importe quelle langue — glisse, clique ou Ctrl+V</span>
              </div>
              <div className="lib-grid">
                {concepts.map((c) => (
                  <div className="lib-thumb" key={c.id}>
                    <img src={c.dataUrl} alt="concept" />
                    <button
                      className="ref-remove"
                      aria-label="Retirer ce concept"
                      onClick={() => setConcepts((prev) => prev.filter((x) => x.id !== c.id))}
                    >
                      ✕
                    </button>
                  </div>
                ))}
                <button
                  className="lib-add"
                  aria-label="Ajouter des concepts"
                  onClick={() => conceptInputRef.current?.click()}
                >
                  <IconImagePlus />
                </button>
                <input
                  ref={conceptInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  hidden
                  onChange={(e) => {
                    addLibraryFiles(e.target.files, "concept");
                    e.target.value = "";
                  }}
                />
              </div>
            </div>

            <div className="lib-block product">
              <div className="lib-head">
                <span className="lib-title">Produit</span>
                <span className="lib-count">{staticProducts.length}</span>
                <span className="lib-hint">photos de TON produit</span>
              </div>
              <div className="lib-grid">
                {staticProducts.map((p) => (
                  <div className="lib-thumb" key={p.id}>
                    <img src={p.dataUrl} alt="produit" />
                    <button
                      className="ref-remove"
                      aria-label="Retirer cette photo produit"
                      onClick={() =>
                        setStaticProducts((prev) => prev.filter((x) => x.id !== p.id))
                      }
                    >
                      ✕
                    </button>
                  </div>
                ))}
                <button
                  className="lib-add"
                  aria-label="Ajouter des photos produit"
                  onClick={() => productInputRef.current?.click()}
                >
                  <IconImagePlus />
                </button>
                <input
                  ref={productInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  hidden
                  onChange={(e) => {
                    addLibraryFiles(e.target.files, "product");
                    e.target.value = "";
                  }}
                />
              </div>
            </div>
          </div>
        )}

        {isAudioSection ? (
          <AudioList
            items={visibleItems}
            kind={section}
            downloadOne={downloadOne}
            removeItem={removeItem}
            recreateItem={recreateItem}
            retryItem={retryItem}
            credits={credits}
            creditsError={creditsError}
            setAccountOpen={setAccountOpen}
          />
        ) : visibleItems.length === 0 ? (
          <div className="empty-state">
            <div className="ghost-grid" aria-hidden="true">
              <span className="ghost g-tall" />
              <span className="ghost g-square" />
              <span className="ghost g-wide" />
              <span className="ghost g-square" />
              <span className="ghost g-tall" />
            </div>
            {/* Sans clé API, rien ne partira : autant le dire ici plutôt que
                de laisser l'utilisateur écrire un prompt pour rien. Le test
                porte sur l'échec du relevé de crédits, car une clé peut aussi
                venir de .env.local côté serveur. */}
            {credits == null && creditsError ? (
              <>
                <h2>Ajoute ta clé API kie.ai</h2>
                <span>{creditsError}</span>
                <div style={{ display: "flex", gap: 8 }}>
                  <button className="acc-btn primary" onClick={() => setAccountOpen(true)}>
                    Coller ma clé
                  </button>
                  <a
                    className="acc-btn"
                    href="https://kie.ai/api-key"
                    target="_blank"
                    rel="noreferrer"
                    style={{ textAlign: "center", textDecoration: "none" }}
                  >
                    Obtenir une clé
                  </a>
                </div>
              </>
            ) : (
              <>
                <h2>
                  {section === "statics"
                    ? "Génère tes statics en masse"
                    : `Crée ${isImage ? "ta première image" : "ta première vidéo"}`}
                </h2>
                <span>
                  {section === "statics"
                    ? "Ajoute des concepts au dossier, ton produit, choisis le nombre — l'IA décline"
                    : isImage
                    ? "Jusqu'à 8 en parallèle ✦"
                    : "Kling 3.0 · Seedance 2.0"}
                </span>
                {/* Les raccourcis ne se devinent pas : on les montre là où
                    l'écran est de toute façon vide */}
                <span>⌘/Ctrl + Entrée pour lancer · « / » pour revenir au prompt</span>
              </>
            )}
          </div>
        ) : (
          <div
            className="masonry"
            style={{ "--cols": columns }}
          >
            {visibleItems.map((it) => {
              // Copie archivée en priorité ; sinon l'URL kie.ai d'origine,
              // encore bonne les premiers jours, le temps que la copie se fasse.
              const url = displayUrls(it, signedUrls)[0];
              const pending = PENDING_STATES.includes(it.state);
              const selected = selectedIds.has(it.id);
              return (
                <div
                  className={`m-card ${!url ? ratioClass(it.aspectRatio) : ""} ${selected ? "selected" : ""}`}
                  key={it.id}
                >
                  {url && (
                    <button
                      className="m-select"
                      title={selected ? "Désélectionner" : "Sélectionner"}
                      aria-pressed={selected}
                      aria-label={selected ? "Désélectionner" : "Sélectionner"}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleSelect(it.id);
                      }}
                    >
                      {selected && <IconCheck />}
                    </button>
                  )}
                  {pending && (
                    <div className="m-pending">
                      <div className="shimmer" aria-hidden="true" />
                      <div className="pending-label">
                        <div className="spinner" />
                        {it.state === "generating"
                          ? `Génération…${it.progress ? ` ${it.progress}%` : ""}`
                          : "En file d'attente…"}
                      </div>
                    </div>
                  )}
                  {it.state === "fail" && (
                    // Relance directement la même génération (même modèle,
                    // mêmes réglages) — contrairement à « Recréer » (rail au
                    // survol d'une carte réussie), qui ne fait que recharger
                    // le composer pour permettre une modification avant de
                    // relancer à la main.
                    <div className="m-fail">
                      ⚠️ Échec
                      <br />
                      <span>{it.failMsg || "Erreur de génération"}</span>
                      <br />
                      <button
                        className="acc-btn"
                        style={{ marginTop: 8 }}
                        onClick={(e) => {
                          e.stopPropagation();
                          retryItem(it);
                        }}
                      >
                        Réessayer
                      </button>
                    </div>
                  )}
                  {it.state === "success" && url &&
                    (it.type === "video" ? (
                      <video
                        src={url}
                        muted
                        loop
                        playsInline
                        autoPlay
                        ref={revealRef}
                        onLoadedData={reveal}
                        onError={reveal}
                        onClick={() => openLightbox(it)}
                      />
                    ) : (
                      <img
                        src={url}
                        alt={it.prompt}
                        loading="lazy"
                        ref={revealRef}
                        onLoad={reveal}
                        onError={reveal}
                        onClick={() => openLightbox(it)}
                      />
                    ))}
                  <div className="m-overlay">
                    <span className="card-model">{it.model}</span>
                    <div className="m-overlay-prompt">{it.prompt}</div>
                  </div>

                  {/* Colonne d'actions au survol. Hors de .m-overlay pour que
                      le menu « … » ne soit pas coupé par son opacité. */}
                  {url && (
                    <div className="m-rail">
                      {/* Le cœur n'a pas d'infobulle : l'état plein/vide suffit */}
                      <button
                        className={`m-rail-btn ${metaOf(it.id).fav ? "fav" : ""}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleFav(it.id);
                        }}
                        aria-pressed={metaOf(it.id).fav}
                        aria-label={
                          metaOf(it.id).fav ? "Retirer des favoris" : "Ajouter aux favoris"
                        }
                      >
                        <IconHeart filled={metaOf(it.id).fav} />
                      </button>

                      <button
                        className="m-rail-btn"
                        data-tip="Télécharger"
                        aria-label="Télécharger"
                        onClick={(e) => {
                          e.stopPropagation();
                          downloadOne(url, it.type === "video" ? "mp4" : "png");
                        }}
                      >
                        <IconDownload />
                      </button>

                      <button
                        className="m-rail-btn"
                        data-tip="Recréer"
                        aria-label="Recréer avec ces réglages"
                        onClick={(e) => {
                          e.stopPropagation();
                          recreateItem(it);
                        }}
                      >
                        <IconRecreate />
                      </button>

                      <div className="m-more-wrap">
                        <button
                          className="m-rail-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            setCardMenuFolders(false);
                            setCardMenuUpscale(false);
                            setCardMenuId((v) => (v === it.id ? null : it.id));
                          }}
                          aria-haspopup="menu"
                          aria-expanded={cardMenuId === it.id}
                          aria-label="Plus d'actions"
                        >
                          <IconDots />
                        </button>

                        {cardMenuId === it.id && (
                          <div
                            className="m-menu"
                            ref={placeCardMenu}
                            role="menu"
                            aria-label="Actions sur ce média"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              onClick={() => {
                                openLightbox(it);
                                setCardMenuId(null);
                              }}
                            >
                              <IconOpen /> Ouvrir
                            </button>
                            <button
                              onClick={() => {
                                recreateItem(it);
                                setCardMenuId(null);
                              }}
                            >
                              <IconRecreate /> Recréer
                            </button>
                            <button
                              onClick={() => {
                                copyPrompt(it.prompt);
                                setCardMenuId(null);
                              }}
                            >
                              <IconPencil /> Copier le prompt
                            </button>

                            <div className="m-menu-sep" />
                            {/* Les retouches sont des modèles IMAGE : envoyer
                                l'URL d'un .mp4 à Topaz, Recraft ou Ideogram
                                crée une tâche payante (jusqu'à 20 crédits pour
                                l'agrandissement) vouée à l'échec. */}
                            {it.type !== "video" && (
                              <>

                              {/* Retouches : produisent une nouvelle image */}
                              <button
                                aria-expanded={cardMenuUpscale}
                                onClick={() => setCardMenuUpscale((v) => !v)}
                              >
                                <IconExpand /> Agrandir
                                <IconChevron open={cardMenuUpscale} />
                              </button>
                              {cardMenuUpscale && (
                                <div className="m-menu-sub">
                                  {findTransform("upscale").options.map((o) => (
                                    <button
                                      key={o.value}
                                      onClick={() => {
                                        runTransform(it, "upscale", { option: o.value });
                                        setCardMenuId(null);
                                      }}
                                    >
                                      {o.label}
                                    </button>
                                  ))}
                                </div>
                              )}

                              <button
                                onClick={() => {
                                  runTransform(it, "removebg");
                                  setCardMenuId(null);
                                }}
                              >
                                <IconScissors /> Détourer le fond
                              </button>

                              <button
                                onClick={() => {
                                  setEraser({ item: it });
                                  setCardMenuId(null);
                                }}
                              >
                                <IconEraser /> Gommer un objet
                              </button>

                              </>
                            )}
                            <div className="m-menu-sep" />

                            <button
                              onClick={() => {
                                toggleFav(it.id);
                                setCardMenuId(null);
                              }}
                            >
                              <IconHeart filled={metaOf(it.id).fav} />
                              {metaOf(it.id).fav ? "Retirer des favoris" : "Ajouter aux favoris"}
                            </button>

                            <button
                              aria-expanded={cardMenuFolders}
                              onClick={() => setCardMenuFolders((v) => !v)}
                            >
                              <IconFolder /> Ajouter à un dossier
                              <IconChevron open={cardMenuFolders} />
                            </button>
                            {cardMenuFolders && (
                              <div className="m-menu-sub">
                                {folders.length === 0 && (
                                  <span className="m-menu-empty">Aucun dossier</span>
                                )}
                                {folders.map((f) => (
                                  <button
                                    key={f.id}
                                    onClick={() => {
                                      addToFolder([it.id], f.id);
                                      setCardMenuId(null);
                                    }}
                                  >
                                    <IconFolder /> {f.name}
                                  </button>
                                ))}
                              </div>
                            )}

                            <button
                              onClick={() => {
                                downloadOne(url, it.type === "video" ? "mp4" : "png");
                                setCardMenuId(null);
                              }}
                            >
                              <IconDownload /> Télécharger
                            </button>

                            <div className="m-menu-sep" />

                            <button
                              className="danger"
                              onClick={() => {
                                removeItem(it.id);
                                setCardMenuId(null);
                              }}
                            >
                              <IconTrash /> Supprimer
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
          </>
        )}
      </main>

      {/* ----- Barre de sélection groupée ----- */}
      {selectedIds.size > 0 && (
        <div className="selection-bar" role="toolbar" aria-label="Actions sur la sélection">
          <span className="selection-count">{selectedIds.size} sélectionnée{selectedIds.size > 1 ? "s" : ""}</span>
          <button className="selection-btn" onClick={downloadSelected}>
            <IconDownload /> Télécharger
          </button>

          {/* Ajouter la sélection à un dossier */}
          <div className="sel-folder">
            <button
              className="selection-btn"
              aria-haspopup="menu"
              aria-expanded={folderPickerOpen}
              onClick={() => setFolderPickerOpen((v) => !v)}
            >
              <IconFolder /> Ajouter à
            </button>
            {folderPickerOpen && (
              <div className="sel-folder-menu" role="menu" aria-label="Ranger dans un dossier">
                {folders.map((f) => (
                  <button
                    key={f.id}
                    onClick={() => {
                      addToFolder(Array.from(selectedIds), f.id);
                      setFolderPickerOpen(false);
                      clearSelection();
                    }}
                  >
                    <IconFolder />
                    <span>{f.name}</span>
                    <em>{counts.byFolder[f.id] || 0}</em>
                  </button>
                ))}
                {pickerNewName === null ? (
                  <button className="sel-folder-new" onClick={() => setPickerNewName("")}>
                    + Nouveau dossier
                  </button>
                ) : (
                  <input
                    className="as-folder-input"
                    autoFocus
                    aria-label="Nom du nouveau dossier"
                    placeholder="Nom du dossier…"
                    value={pickerNewName}
                    onChange={(e) => setPickerNewName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        const id = createFolder(pickerNewName);
                        if (id) {
                          addToFolder(Array.from(selectedIds), id);
                          clearSelection();
                        }
                        setPickerNewName(null);
                        setFolderPickerOpen(false);
                      } else if (e.key === "Escape") setPickerNewName(null);
                    }}
                  />
                )}
              </div>
            )}
          </div>

          <button
            className="selection-btn"
            onClick={() => {
              // Un seul appel pour tout le lot : en boucle, chaque itération
              // repartait de la même base et écrasait la précédente.
              toggleFav(Array.from(selectedIds));
              clearSelection();
            }}
          >
            <IconHeart filled={false} /> Favori
          </button>
          {/* Suppression définitive : le premier clic arme, le second exécute.
              Libellé ET couleur changent — sur une action irréversible, un
              simple changement de texte se remarque trop peu. */}
          <button
            className={`selection-btn danger ${deleteArmed ? "armed" : ""}`}
            onClick={deleteSelected}
            title={
              deleteArmed
                ? "Clique à nouveau pour supprimer définitivement"
                : "Supprimer la sélection"
            }
          >
            {deleteArmed
              ? `✕ Confirmer (${selectedIds.size})`
              : "✕ Supprimer"}
          </button>
          <button
            className="selection-btn"
            onClick={() => {
              setDeleteArmed(false);
              clearSelection();
            }}
          >
            Annuler
          </button>
        </div>
      )}

      {/* ----- Composer flottant (masqué dans la bibliothèque) ----- */}
      <div
        className={`composer ${dragOver ? "drag-over" : ""} ${
          selectedIds.size > 0 || isAssets || isTool || isBulk || isWorkflows ? "composer-hidden" : ""
        }`}
        ref={composerRef}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          // La voix et la musique ne prennent pas d'image de référence : sans
          // cette garde, déposer un fichier ici l'aurait envoyé en silence
          // vers les références vidéo (comportement par défaut d'`addFiles`
          // pour toute section autre que « image »).
          if (isAudioSection) return;
          if (section === "statics") {
            addLibraryFiles(e.dataTransfer.files, "concept");
          } else {
            addFiles(e.dataTransfer.files, section);
          }
        }}
      >
        {/* role="alert" : une erreur de génération doit être annoncée tout de
            suite, pas découverte au prochain balayage de l'écran */}
        {error && (
          <div className="composer-error" role="alert">
            {error}
          </div>
        )}

        {isAudioSection ? (
          section === "speech" ? (
            <>
              <textarea
                ref={promptRef}
                className="composer-input"
                rows={1}
                placeholder="Le texte à lire à voix haute…"
                aria-label="Texte à lire"
                value={speechPrompt}
                onChange={(e) => setSpeechPrompt(e.target.value)}
              />
              <div className="composer-controls">
                <div className="composer-left">
                  <PillMenu
                    id="speechmodel"
                    openMenu={openMenu}
                    setOpenMenu={setOpenMenu}
                    label={
                      <>
                        <span className="c-pill-badge">
                          <VendorLogo vendor={currentSpeechModel.vendor} logo={currentSpeechModel.logo} size={14} />
                        </span>
                        {currentSpeechModel.name}
                      </>
                    }
                  >
                    <div className="pop-head pop-head-row">
                      <span>Modèle</span>
                      <button
                        type="button"
                        className={`pop-sort-toggle ${sortMode ? "active" : ""}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSortMode((v) => !v);
                        }}
                      >
                        {sortMode ? "Confirmer" : "Trier"}
                      </button>
                    </div>
                    {sortMode ? (
                      <Reorder.Group
                        as="div"
                        axis="y"
                        className="pop-sort-list"
                        values={orderedSpeechModels}
                        onReorder={(newModels) => setModelOrderList("speech", newModels.map((x) => x.id))}
                      >
                        {orderedSpeechModels.map((m) => (
                          <SortableModelRow key={m.id} m={m} />
                        ))}
                      </Reorder.Group>
                    ) : (
                      orderedSpeechModels.map((m) => (
                          <PopOption
                            key={m.id}
                            selected={m.id === speechModel}
                            onClick={() => {
                              setSpeechModel(m.id);
                              setOpenMenu(null);
                            }}
                          >
                            <span className="pop-model">
                              <span className="pop-model-icon">
                                <VendorLogo vendor={m.vendor} logo={m.logo} size={20} />
                              </span>
                              <span className="pop-model-text">
                                <span className="pop-model-name">{m.name}</span>
                                {m.desc && <span className="pop-model-desc">{m.desc}</span>}
                              </span>
                            </span>
                          </PopOption>
                        ))
                    )}
                  </PillMenu>

                  <PillMenu
                    id="speechvoice"
                    openMenu={openMenu}
                    setOpenMenu={setOpenMenu}
                    title="Voix"
                    label={
                      currentSpeechModel.voices.find((v) => v.id === speechVoice)?.name ||
                      "Voix"
                    }
                  >
                    {currentSpeechModel.voices.map((v) => (
                      <PopOption
                        key={v.id}
                        selected={v.id === speechVoice}
                        onClick={() => {
                          setSpeechVoice(v.id);
                          setOpenMenu(null);
                        }}
                      >
                        {v.name}
                      </PopOption>
                    ))}
                  </PillMenu>

                  {/* Réglages fins ElevenLabs — absents chez Gemini (schéma
                      speakers[]/dialogue_turns[] totalement différent), donc
                      masqués pour ces deux modèles plutôt que désactivés en
                      silence. */}
                  {currentSpeechModel.vendor === "ElevenLabs" && (
                    <PillMenu
                      id="speechsettings"
                      openMenu={openMenu}
                      setOpenMenu={setOpenMenu}
                      title="Réglages voix"
                      label="Réglages"
                    >
                      <div className="settings-panel">
                        {currentSpeechModel.stabilityMode === "discrete" ? (
                          <div className="settings-row">
                            <span>Stabilité</span>
                            <div className="settings-seg">
                              {[
                                { v: 0, label: "Variable" },
                                { v: 0.5, label: "Naturel" },
                                { v: 1, label: "Robuste" },
                              ].map((opt) => (
                                <button
                                  key={opt.v}
                                  className={`settings-seg-btn ${speechStability === opt.v ? "active" : ""}`}
                                  onClick={() => setSpeechStability(opt.v)}
                                >
                                  {opt.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        ) : (
                          <label className="settings-row">
                            <span>Stabilité</span>
                            <input
                              type="range"
                              min="0"
                              max="1"
                              step="0.05"
                              value={speechStability}
                              onChange={(e) => setSpeechStability(Number(e.target.value))}
                            />
                            <em>{speechStability.toFixed(2)}</em>
                          </label>
                        )}

                        {currentSpeechModel.stabilityMode !== "discrete" && (
                          <>
                            <label className="settings-row">
                              <span>Similarité</span>
                              <input
                                type="range"
                                min="0"
                                max="1"
                                step="0.05"
                                value={speechSimilarity}
                                onChange={(e) => setSpeechSimilarity(Number(e.target.value))}
                              />
                              <em>{speechSimilarity.toFixed(2)}</em>
                            </label>
                            <label className="settings-row">
                              <span>Style</span>
                              <input
                                type="range"
                                min="0"
                                max="1"
                                step="0.05"
                                value={speechStyle}
                                onChange={(e) => setSpeechStyle(Number(e.target.value))}
                              />
                              <em>{speechStyle.toFixed(2)}</em>
                            </label>
                            <label className="settings-row">
                              <span>Vitesse</span>
                              <input
                                type="range"
                                min="0.7"
                                max="1.2"
                                step="0.05"
                                value={speechSpeed}
                                onChange={(e) => setSpeechSpeed(Number(e.target.value))}
                              />
                              <em>{speechSpeed.toFixed(2)}×</em>
                            </label>
                          </>
                        )}

                        {/* Toujours affiché — même quand le modèle ne
                            l'accepte pas — pour ne pas laisser croire que le
                            réglage a disparu en changeant de modèle. */}
                        <label className="settings-row settings-row-select">
                          <span>Langue</span>
                          {currentSpeechModel.supportsLanguage ? (
                            <select
                              value={speechLanguage}
                              onChange={(e) => setSpeechLanguage(e.target.value)}
                            >
                              {SPEECH_LANGUAGES.map((l) => (
                                <option key={l.code} value={l.code}>
                                  {l.name}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span
                              className="settings-note"
                              title="Ce modèle détecte automatiquement la langue du texte — il n'accepte pas de langue forcée (docs.kie.ai)."
                            >
                              Auto (détection du texte)
                            </span>
                          )}
                        </label>
                      </div>
                    </PillMenu>
                  )}
                </div>

                <div className="composer-right">
                  <button
                    className="generate-btn"
                    onClick={generateAudio}
                    disabled={busy}
                    aria-busy={busy}
                    title="Raccourci : ⌘/Ctrl + Entrée"
                  >
                    {busy ? (
                      "Lancement…"
                    ) : (
                      <>
                        {confirmCost === speechCost ? "Confirmer" : "Générer"}{" "}
                        <span className="gen-cost">
                          ✦ ~{formatCost(speechCost)}
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </>
          ) : (
            <>
              <textarea
                ref={promptRef}
                className="composer-input"
                rows={1}
                placeholder={
                  musicInstrumental
                    ? "Thème ou ambiance (facultatif pour une version instrumentale)…"
                    : "Écris les paroles de la chanson — elles seront chantées telles quelles…"
                }
                aria-label={musicInstrumental ? "Thème de la musique" : "Paroles de la chanson"}
                value={musicPrompt}
                onChange={(e) => setMusicPrompt(e.target.value)}
              />
              <div className="composer-controls">
                <div className="composer-left">
                  <PillMenu
                    id="musicstyle"
                    openMenu={openMenu}
                    setOpenMenu={setOpenMenu}
                    title="Style"
                    label={musicStyle}
                  >
                    {currentMusicModel.styles.map((s) => (
                      <PopOption
                        key={s}
                        selected={s === musicStyle}
                        onClick={() => {
                          setMusicStyle(s);
                          setOpenMenu(null);
                        }}
                      >
                        {s}
                      </PopOption>
                    ))}
                  </PillMenu>

                  {/* Suno n'a pas de paramètre `language` dédié : le choix
                      s'ajoute au style envoyé à l'API (voir
                      MUSIC_MODELS.buildInput) plutôt que d'être un champ à
                      part — une orientation, pas une garantie stricte. */}
                  <PillMenu
                    id="musiclanguage"
                    openMenu={openMenu}
                    setOpenMenu={setOpenMenu}
                    title="Langue des paroles"
                    label={
                      MUSIC_LANGUAGES.find((l) => l.code === musicLanguage)?.name || "Auto"
                    }
                  >
                    {MUSIC_LANGUAGES.map((l) => (
                      <PopOption
                        key={l.code}
                        selected={l.code === musicLanguage}
                        onClick={() => {
                          setMusicLanguage(l.code);
                          setOpenMenu(null);
                        }}
                      >
                        {l.name}
                      </PopOption>
                    ))}
                  </PillMenu>

                  <button
                    className={`c-pill ${musicInstrumental ? "active" : ""}`}
                    onClick={() => setMusicInstrumental((v) => !v)}
                    title="Sans paroles"
                  >
                    {musicInstrumental ? "Instrumental" : "Avec paroles"}
                  </button>
                </div>

                <div className="composer-right">
                  <button
                    className="generate-btn"
                    onClick={generateAudio}
                    disabled={busy}
                    aria-busy={busy}
                    title="Raccourci : ⌘/Ctrl + Entrée"
                  >
                    {busy ? (
                      "Lancement…"
                    ) : (
                      <>
                        {confirmCost === musicCost ? "Confirmer" : "Générer"}{" "}
                        <span className="gen-cost">
                          ✦ {musicIsEstimate ? "~" : ""}{musicCost}
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </>
          )
        ) : section === "statics" ? (
          <>
            <textarea
              ref={promptRef}
              className="composer-input"
              rows={2}
              placeholder="Instructions optionnelles (offre, ton, éléments à mettre en avant…)"
              aria-label="Instructions pour les statics"
              value={statInstructions}
              onChange={(e) => setStatInstructions(e.target.value)}
            />
            <div className="composer-controls">
              <div className="composer-left">
                <PillMenu
                  id="smodel"
                  openMenu={openMenu}
                  setOpenMenu={setOpenMenu}
                  title="Modèle"
                  label={
                    <>
                      <span className="c-pill-badge">
                        <VendorLogo vendor={statModelObj.vendor} logo={statModelObj.logo} size={14} />
                      </span>
                      {statModelObj.name}
                    </>
                  }
                >
                  {/* Les statics repartent d'images de référence : on n'expose
                      que les modèles qui en acceptent */}
                  {applyModelOrder(IMAGE_MODELS, modelOrder.image).filter((m) => (m.maxRefs ?? 0) > 0).map((m) => (
                    <PopOption
                      key={m.id}
                      selected={m.id === statModel}
                      onClick={() => {
                        setStatModel(m.id);
                        // Tous les modèles n'exposent pas de format (Wan 2.6 n'en
                        // accepte aucun) : sans cette garde, les sélectionner plante.
                        if (m.aspectRatios?.length && !m.aspectRatios.includes(statRatio))
                          setStatRatio(m.aspectRatios[0]);
                        setOpenMenu(null);
                      }}
                    >
                      <span className="pop-model">
                        <span className="pop-model-icon">
                          <VendorLogo vendor={m.vendor} logo={m.logo} size={20} />
                        </span>
                        <span className="pop-model-text">
                          <span className="pop-model-name">{m.name}</span>
                          {m.desc && <span className="pop-model-desc">{m.desc}</span>}
                        </span>
                      </span>
                    </PopOption>
                  ))}
                </PillMenu>

                <PillMenu
                  id="sratio"
                  openMenu={openMenu}
                  setOpenMenu={setOpenMenu}
                  title="Format"
                  label={
                    <>
                      <IconRatio /> {statRatio}
                    </>
                  }
                >
                  {["4:5", "1:1", "9:16", "16:9", "3:4"].map((r) => (
                    <PopOption
                      key={r}
                      selected={r === statRatio}
                      onClick={() => {
                        setStatRatio(r);
                        setOpenMenu(null);
                      }}
                    >
                      <span className="pop-model">
                        <RatioShape ratio={r} />
                        {r}
                      </span>
                    </PopOption>
                  ))}
                </PillMenu>

</div>

              <div className="composer-right">
                <div className="count-stepper" role="group" aria-label="Nombre de statics">
                  <button
                    className="step-btn"
                    aria-label="Un static de moins"
                    onClick={() => setStatCount(Math.max(1, statN - 1))}
                    disabled={statN <= 1}
                  >
                    −
                  </button>
                  <input
                    className="count-input"
                    type="number"
                    min="1"
                    max="100"
                    aria-label="Nombre de statics à générer"
                    value={statCount}
                    onChange={(e) => setStatCount(e.target.value === "" ? "" : parseInt(e.target.value, 10))}
                    onBlur={() => setStatCount(statN)}
                  />
                  <button
                    className="step-btn"
                    aria-label="Un static de plus"
                    onClick={() => setStatCount(Math.min(100, statN + 1))}
                    disabled={statN >= 100}
                  >
                    ＋
                  </button>
                </div>

                <button
                  className="generate-btn"
                  onClick={generateStatics}
                  disabled={busy}
                  aria-busy={busy}
                  title="Raccourci : ⌘/Ctrl + Entrée"
                >
                  {busy && statProgress ? (
                    `Lancement ${statProgress.done}/${statProgress.total}…`
                  ) : (
                    <>
                      Générer {statN}{" "}
                      <span className="gen-cost">
                        ✦ {statIsEstimate ? "~" : ""}
                        {statTotal}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
        {/* `refBoutonAjout` (calculé plus haut) se place à côté des miniatures
            quand il y en a — une seule rangée au-dessus du texte, comme
            Higgsfield — sinon à côté du texte, inchangé. Avant, il restait
            TOUJOURS sur la ligne du texte, laissant les miniatures seules
            sur leur propre ligne au-dessus. */}
        {refs.length > 0 && (
          <div className="composer-refs">
            {refs.map((r) => (
              <div className={`ref-thumb ${r.error ? "err" : ""}`} key={r.id}>
                <img src={r.preview} alt="référence" />
                {r.uploading && (
                  <div className="ref-overlay">
                    <div className="spinner small" />
                  </div>
                )}
                {r.error && <div className="ref-overlay err-mark" title={r.error} role="alert">⚠️</div>}
                <button
                  className="ref-remove"
                  title="Retirer"
                  aria-label="Retirer cette image de référence"
                  onClick={() => removeRef(r.id, section)}
                >
                  ✕
                </button>
              </div>
            ))}
            {refBoutonAjout}
          </div>
        )}

        <div className="composer-top">
          {refs.length === 0 && refBoutonAjout}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple={isImage}
            hidden
            onChange={(e) => {
              addFiles(e.target.files, section);
              e.target.value = "";
            }}
          />
          {/* Cmd/Ctrl+Entrée est géré globalement (voir l'effet clavier) : le
              garder aussi ici lancerait deux fois la même génération. */}
          <textarea
            ref={promptRef}
            className="composer-input"
            rows={1}
            placeholder={isImage ? "Décris ton image…" : "Décris ta vidéo…"}
            aria-label={isImage ? "Prompt de l'image" : "Prompt de la vidéo"}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
        </div>

        <div className="composer-controls">
          <div className="composer-left">
            {/* Préréglages e-commerce — images uniquement : les modèles vidéo
                n'acceptent pas les mêmes formats et la plupart de ces cadrages
                n'ont pas de sens en animation.
                Masqué temporairement (pas encore voulu dans l'UI) : le code
                reste tel quel pour pouvoir le réactiver d'un coup. */}
            {false && isImage && (
              <PillMenu
                id="preset"
                openMenu={openMenu}
                setOpenMenu={setOpenMenu}
                title="Préréglages e-commerce"
                label="Préréglages"
              >
                {PROMPT_PRESETS.map((p) => (
                  <PopOption key={p.id} selected={false} onClick={() => applyPreset(p)}>
                    <span className="pop-model-name">{p.label}</span>
                    <span className="pop-tag">{p.categorie}</span>
                  </PopOption>
                ))}
              </PillMenu>
            )}

            {/* Modèle */}
            <PillMenu
              id="model"
              openMenu={openMenu}
              setOpenMenu={setOpenMenu}
              label={
                <>
                  <span className="c-pill-badge">
                    <VendorLogo vendor={currentModel.vendor} logo={currentModel.logo} size={14} />
                  </span>
                  {currentModel.name}
                </>
              }
            >
              {!sortMode && (
                <div className="pop-search">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                    <circle cx="11" cy="11" r="7" />
                    <path d="m20 20-3.5-3.5" />
                  </svg>
                  <input
                    placeholder="Rechercher…"
                    aria-label="Rechercher un modèle"
                    value={modelSearch}
                    onChange={(e) => setModelSearch(e.target.value)}
                    // Pas d'autofocus : sur mobile, ça ouvrait le clavier dès
                    // l'ouverture du menu alors que la plupart du temps on
                    // vient juste choisir un modèle dans la liste, pas taper.
                  />
                </div>
              )}
              <div className="pop-head pop-head-row">
                <span>✦ Modèles</span>
                <button
                  type="button"
                  className={`pop-sort-toggle ${sortMode ? "active" : ""}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSortMode((v) => !v);
                  }}
                >
                  {sortMode ? "Confirmer" : "Trier"}
                </button>
              </div>
              {sortMode ? (
                <Reorder.Group
                  as="div"
                  axis="y"
                  className="pop-sort-list"
                  values={models}
                  onReorder={(newModels) => setModelOrderList(section, newModels.map((x) => x.id))}
                >
                  {models.map((m) => (
                    <SortableModelRow key={m.id} m={m} />
                  ))}
                </Reorder.Group>
              ) : (
                models
                  .filter((m) => m.name.toLowerCase().includes(modelSearch.toLowerCase()))
                  .map((m) => (
                    <PopOption
                      key={m.id}
                      selected={m.id === currentModel.id}
                      onClick={() => {
                        // Chaque modèle a ses propres listes d'options : on
                        // resynchronise pour ne jamais envoyer une valeur qu'il
                        // n'accepte pas.
                        if (isImage) {
                          setImgModel(m.id);
                          if (m.aspectRatios?.length && !m.aspectRatios.includes(imgRatio))
                            setImgRatio(m.aspectRatios[0]);
                          // Nano Banana (l'original) n'a aucun palier de
                          // résolution : sans cette garde, le cliquer plantait
                          // toute l'app (TypeError sur `.includes` d'undefined).
                          // Même défaut, même correctif que celui déjà posé sur
                          // la branche vidéo juste en dessous.
                          if (m.resolutions?.length && !m.resolutions.includes(imgRes))
                            setImgRes(m.resolutions[0]);
                        } else {
                          setVidModel(m.id);
                          if (m.aspectRatios?.length && !m.aspectRatios.includes(vidRatio))
                            setVidRatio(m.aspectRatios[0]);
                          if (!m.durations.includes(vidDuration)) {
                            setVidDuration(m.durations.includes("5") ? "5" : m.durations[0]);
                          }
                          if (m.resolutions && !m.resolutions.includes(vidRes)) {
                            setVidRes(m.resolutions.includes("720p") ? "720p" : m.resolutions[0]);
                          }
                          if (m.modes && !m.modes.includes(vidMode)) setVidMode(m.modes[0]);
                        }
                        setOpenMenu(null);
                        setModelSearch("");
                      }}
                    >
                      {/* Le badge (« NEW »/« FAST ») encombrait la ligne sans
                          aider à choisir ; la description, elle, reste utile. */}
                      <span className="pop-model">
                        <span className="pop-model-icon">
                          <VendorLogo vendor={m.vendor} logo={m.logo} size={20} />
                        </span>
                        <span className="pop-model-text">
                          <span className="pop-model-name">{m.name}</span>
                          {m.desc && <span className="pop-model-desc">{m.desc}</span>}
                        </span>
                      </span>
                    </PopOption>
                  ))
              )}
            </PillMenu>

            {/* Format — masqué pour les modèles dont l'API n'accepte aucun
                ratio (Wan 2.6) : proposer un réglage sans effet est pire que
                de ne rien proposer. Même motif que la résolution ci-dessous. */}
            {currentModel.aspectRatios?.length > 0 && (
            <PillMenu
              id="ratio"
              openMenu={openMenu}
              setOpenMenu={setOpenMenu}
              title="Format"
              label={
                <>
                  <IconRatio /> {currentRatio === "auto" ? "Auto" : currentRatio}
                </>
              }
            >
              {currentModel.aspectRatios.map((r) => (
                <PopOption
                  key={r}
                  selected={r === currentRatio}
                  onClick={() => {
                    (isImage ? setImgRatio : setVidRatio)(r);
                    setOpenMenu(null);
                  }}
                >
                  <span className="pop-model">
                    <RatioShape ratio={r} />
                    {r === "auto" ? "Auto" : r}
                  </span>
                </PopOption>
              ))}
            </PillMenu>
            )}

            {/* Résolution (image + seedance). La condition portait sur `isImage`
                seul, en supposant que tout modèle image a des paliers de
                résolution — vrai jusqu'à Nano Banana, qui n'en a aucun : le
                `.map` juste en dessous plantait dès que ce modèle était
                sélectionné, sans même ouvrir le menu. On teste désormais la
                vraie donnée, pour l'image comme pour la vidéo. */}
            {currentModel.resolutions?.length > 0 && (
              <PillMenu
                id="res"
                openMenu={openMenu}
                setOpenMenu={setOpenMenu}
                title="Qualité"
                label={
                  <>
                    <IconQuality /> {isImage ? imgRes : vidRes}
                  </>
                }
              >
                {currentModel.resolutions.map((r) => (
                  <PopOption
                    key={r}
                    selected={r === (isImage ? imgRes : vidRes)}
                    onClick={() => {
                      (isImage ? setImgRes : setVidRes)(r);
                      setOpenMenu(null);
                    }}
                  >
                    {r}
                  </PopOption>
                ))}
              </PillMenu>
            )}

            {/* Durée + qualité + audio (vidéo) */}
            {!isImage && (
              <>
                <PillMenu
                  id="duration"
                  openMenu={openMenu}
                  setOpenMenu={setOpenMenu}
                  title="Durée"
                  label={
                    <>
                      <IconClock /> {vidDuration}s
                    </>
                  }
                >
                  {currentModel.durations.map((d) => (
                    <PopOption
                      key={d}
                      selected={d === vidDuration}
                      onClick={() => {
                        setVidDuration(d);
                        setOpenMenu(null);
                      }}
                    >
                      {d} secondes
                    </PopOption>
                  ))}
                </PillMenu>

                {currentModel.modes && (
                  <PillMenu
                    id="mode"
                    openMenu={openMenu}
                    setOpenMenu={setOpenMenu}
                    title="Qualité"
                    label={MODE_LABELS[vidMode] || vidMode}
                  >
                    {currentModel.modes.map((m) => (
                      <PopOption
                        key={m}
                        selected={m === vidMode}
                        onClick={() => {
                          setVidMode(m);
                          setOpenMenu(null);
                        }}
                      >
                        {MODE_LABELS[m] || m}
                      </PopOption>
                    ))}
                  </PillMenu>
                )}

                {currentModel.audio && (
                  <button
                    className={`c-pill ${vidAudio ? "active" : ""}`}
                    onClick={() => setVidAudio((v) => !v)}
                    title="Audio"
                  >
                    <IconSound muted={!vidAudio} /> {vidAudio ? "Son" : "Muet"}
                  </button>
                )}
              </>
            )}
          </div>

          <div className="composer-right">
            {/* Stepper nombre */}
            <div
              className="count-stepper"
              role="group"
              aria-label={`Nombre de générations : ${count} sur ${maxCount}`}
            >
              <button
                className="step-btn"
                aria-label="Une génération de moins"
                onClick={() => setCount(Math.max(1, count - 1))}
                disabled={count <= 1}
              >
                −
              </button>
              <span className="step-value">
                {count}/{maxCount}
              </span>
              <button
                className="step-btn"
                aria-label="Une génération de plus"
                onClick={() => setCount(Math.min(maxCount, count + 1))}
                disabled={count >= maxCount}
              >
                ＋
              </button>
            </div>

            <button
              className="generate-btn"
              onClick={generate}
              disabled={busy}
              aria-busy={busy}
              title="Raccourci : ⌘/Ctrl + Entrée"
            >
              {busy ? (
                "Lancement…"
              ) : (
                <>
                  {confirmCost === totalCost ? "Confirmer" : "Générer"}{" "}
                  <span className="gen-cost">✦ {costIsEstimate ? "~" : ""}{totalCost}</span>
                </>
              )}
            </button>
          </div>
        </div>
          </>
        )}
      </div>

      {/* ----- Vue détail (style Higgsfield) ----- */}
      {eraser && (
        <EraserModal
          item={eraser.item}
          url={displayUrls(eraser.item, signedUrls)[0]}
          onClose={() => setEraser(null)}
          onApply={async (maskDataUrl, tPrompt) => {
            setEraser(null);
            try {
              const maskUrl = await uploadBlob(maskDataUrl, "mask.png");
              await runTransform(eraser.item, "erase", { maskUrl, prompt: tPrompt });
            } catch (e) {
              setError(e.message || "Échec de l'envoi du masque.");
            }
          }}
        />
      )}

      {lightbox && (
        <div
          className="lightbox"
          onClick={() => setLightbox(null)}
          ref={lightboxDialogRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label="Aperçu du média"
        >
          <div className="lb-stage">
            {lightbox.type === "video" ? (
              <video
                src={displayUrls(lightbox, signedUrls)[0]}
                controls
                autoPlay
                onClick={(e) => e.stopPropagation()}
                onLoadedMetadata={(e) =>
                  setMediaSize(`${e.target.videoWidth}×${e.target.videoHeight}`)
                }
              />
            ) : (
              <img
                src={displayUrls(lightbox, signedUrls)[0]}
                alt={lightbox.prompt}
                onClick={(e) => e.stopPropagation()}
                onLoad={(e) =>
                  setMediaSize(`${e.target.naturalWidth}×${e.target.naturalHeight}`)
                }
              />
            )}

            {/* Flèches visibles au survol : le clavier fonctionnait déjà, mais
                rien ne le laissait deviner. Masquées s'il n'y a qu'un média. */}
            {lbList.length > 1 && (
              <>
                <button
                  className="lb-nav lb-nav-prev"
                  aria-label="Média précédent"
                  onClick={(e) => {
                    e.stopPropagation();
                    stepLightbox(-1);
                  }}
                >
                  <IconChevronLeft />
                </button>
                <button
                  className="lb-nav lb-nav-next"
                  aria-label="Média suivant"
                  onClick={(e) => {
                    e.stopPropagation();
                    stepLightbox(1);
                  }}
                >
                  <IconChevronRight />
                </button>
              </>
            )}
          </div>

          <aside className="lb-panel" onClick={(e) => e.stopPropagation()}>
            <div className="lb-head">
              <div className="acc-head" style={{ padding: 0, flex: 1, minWidth: 0 }}>
                <span className="acc-avatar">
                  {user ? user.email.charAt(0).toUpperCase() : "M"}
                </span>
                <div className="acc-id">
                  <div className="acc-name">{user ? user.email : "Mon studio"}</div>
                  <div className="acc-sub">{user ? "Connecté" : "Mode local"}</div>
                </div>
              </div>
              <button
                className="lb-close"
                onClick={() => setLightbox(null)}
                aria-label="Fermer l'aperçu (Échap)"
                title="Fermer — Échap"
              >
                ✕
              </button>
            </div>

            <div className="lb-section">
              <div className="lb-section-head">
                <span>Prompt</span>
                <button className="lb-copy" onClick={() => copyPrompt(lightbox.prompt)}>
                  {copied ? "✓ Copié" : "Copier"}
                </button>
              </div>
              {lightbox.refs?.length > 0 && (
                <div className="lb-refs">
                  {/* Trois sources par ordre de qualité décroissante : la copie
                      archivée (pleine résolution, permanente), la vignette
                      locale (128 px, gardée depuis l'envoi), puis l'URL kie.ai
                      d'origine — morte au bout de 3 jours. */}
                  {displayRefs(lightbox, signedUrls).map((u, i) => (
                    <img
                      key={i}
                      src={
                        lightbox.refPaths?.length
                          ? u
                          : lightbox.refThumbs?.[i] || u
                      }
                      alt={`référence ${i + 1}`}
                    />
                  ))}
                </div>
              )}
              <div className="lb-prompt">{lightbox.prompt}</div>
            </div>

            <div className="lb-section">
              <div className="lb-section-head">
                <span>Détails</span>
              </div>
              <div className="lb-detail">
                <span>Modèle</span>
                <span>{lightbox.model}</span>
              </div>
              {lightbox.resolution && (
                <div className="lb-detail">
                  <span>Qualité</span>
                  <span>{lightbox.resolution}</span>
                </div>
              )}
              {lightbox.mode && (
                <div className="lb-detail">
                  <span>Mode</span>
                  <span>{MODE_LABELS[lightbox.mode] || lightbox.mode}</span>
                </div>
              )}
              {lightbox.duration && (
                <div className="lb-detail">
                  <span>Durée</span>
                  <span>{lightbox.duration} s</span>
                </div>
              )}
              {lightbox.audio != null && (
                <div className="lb-detail">
                  <span>Audio</span>
                  <span>{lightbox.audio ? "Oui" : "Non"}</span>
                </div>
              )}
              {mediaSize && (
                <div className="lb-detail">
                  <span>Taille</span>
                  <span>{mediaSize}</span>
                </div>
              )}
              {lbIndex >= 0 && lbList.length > 1 && (
                <div className="lb-detail">
                  <span>Position</span>
                  <span>
                    {lbIndex + 1} / {lbList.length} · ← →
                  </span>
                </div>
              )}
              <div className="lb-detail">
                <span>Créé le</span>
                <span>
                  {new Date(lightbox.createdAt).toLocaleDateString("fr-FR", {
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                  })}
                </span>
              </div>
            </div>

            <div className="lb-actions">
              {lightbox.type === "image" && (
                <button
                  className="lb-btn primary"
                  onClick={() => {
                    setSection("video");
                    addUrlRef(displayUrls(lightbox, signedUrls)[0], "video");
                    setLightbox(null);
                  }}
                >
                  ▸ Transformer en vidéo
                </button>
              )}
              <div className="lb-btn-row">
                <button className="lb-btn" onClick={() => recreateItem(lightbox)}>
                  <IconRecreate /> Recréer
                </button>
                {lightbox.type === "image" && (
                  <button
                    className="lb-btn"
                    onClick={() => {
                      setSection("image");
                      addUrlRef(displayUrls(lightbox, signedUrls)[0], "image");
                      setLightbox(null);
                    }}
                  >
                    ⧉ Référence
                  </button>
                )}
              </div>
              <button
                className="lb-btn"
                onClick={() =>
                  downloadOne(
                    displayUrls(lightbox, signedUrls)[0],
                    lightbox.type === "video" ? "mp4" : "png"
                  )
                }
              >
                <IconDownload /> Télécharger
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* ----- Modal d'authentification ----- */}
      {authModal && (
        <div className="auth-overlay" onClick={closeAuth}>
          <div
            className="auth-modal"
            onClick={(e) => e.stopPropagation()}
            ref={authDialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby="auth-title"
          >
            <h2 className="auth-title" id="auth-title">
              {authModal === "register" ? "Créer un compte" : "Se connecter"}
            </h2>
            <p className="auth-subtitle">
              {authModal === "register"
                ? "Synchronise ton historique et ta clé API entre tous tes appareils."
                : "Retrouve ton historique, ta clé API et ta bibliothèque."}
            </p>
            <input
              className="auth-input"
              type="email"
              placeholder="Email"
              aria-label="Email"
              autoComplete="email"
              value={authEmail}
              onChange={(e) => setAuthEmail(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleAuth(authModal)}
              autoFocus
            />
            <input
              className="auth-input"
              type="password"
              placeholder="Mot de passe"
              aria-label="Mot de passe"
              autoComplete={authModal === "register" ? "new-password" : "current-password"}
              value={authPass}
              onChange={(e) => setAuthPass(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleAuth(authModal)}
            />
            {authError && (
              <div className="auth-error" role="alert">
                {authError}
              </div>
            )}
            <button
              className="auth-submit"
              onClick={() => handleAuth(authModal)}
              disabled={authLoading}
              aria-busy={authLoading}
            >
              {authLoading
                ? "Chargement…"
                : authModal === "register"
                  ? "Créer mon compte"
                  : "Se connecter"}
            </button>
            <button
              className="auth-switch"
              onClick={() => {
                setAuthModal(authModal === "register" ? "login" : "register");
                setAuthError("");
              }}
            >
              {authModal === "register"
                ? "Déjà un compte ? Se connecter"
                : "Pas encore de compte ? S'inscrire"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
