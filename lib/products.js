// Bibliothèque de produits — fiches produit + photos réelles servant de
// références de génération.
//
// Pourquoi ce module existe :
// pour qu'un visuel généré ressemble VRAIMENT au produit du client, il faut
// donner au modèle des photos du vrai produit. Les modèles du catalogue
// acceptent jusqu'à 16 images de référence (cf. `maxRefs` dans lib/models.js).
// L'utilisateur enregistre donc son produit une fois, avec plusieurs angles, et
// le réutilise à chaque génération.
//
// Découpage volontaire du fichier :
//   §1 à §7  — PUR. Aucun DOM, aucun réseau, aucun localStorage. Importable
//              côté serveur (route API, rendu SSR) sans précaution.
//   §8       — NAVIGATEUR. Compression canvas. Chaque fonction est gardée par
//              `isBrowser()` et renvoie une erreur explicite ailleurs.
//
// Aucun appel réseau ici, jamais : ni `fetch`, ni client Supabase. Le module
// fournit les données, les garde-fous et les transformations ; l'upload, la
// signature d'URL (lib/media.js) et la synchro (lib/sync.js) se branchent
// dessus depuis l'extérieur.
//
// Agnostique du secteur : un produit est une paire de baskets, un pot de crème,
// une enceinte ou un sac de café. Rien ici ne suppose une niche.

/* ==========================================================================
   §1. RÉGLAGES — compression, quotas, garde-fous
   ========================================================================== */

// Nombre maximal de photos par produit.
// Aligné sur le plafond du catalogue : les meilleurs modèles image acceptent 16
// références (gpt-image-2, nano-banana-pro), la plupart 8 à 14. Au-delà de 16,
// les images supplémentaires seraient de toute façon tronquées à l'envoi.
export const MAX_PHOTOS_PER_PRODUCT = 16;

// --- Compression : LE point critique de ce module -------------------------
//
// Le quota Supabase Storage est facturé PAR PROJET, pas par compte : le Go de
// l'offre gratuite est partagé par tous les utilisateurs de Planche (même
// logique que le plafond de app/api/archive/route.js). Une photo de téléphone
// brute pèse 3 à 8 Mo ; seize d'entre elles saturent à elles seules la part
// équitable d'un utilisateur (~100 Mo).
//
// Or les modèles redimensionnent les références de toute façon, autour de
// 1024 px sur le grand côté. Conserver du 4000 px n'améliore RIEN à la
// génération et coûte le quota de tout le monde.
//
// D'où : 1024 px max, WebP, cible ~150 Ko. Rapport : ~30x moins lourd qu'une
// photo brute, soit 16 photos pour ~2,4 Mo au lieu de ~80 Mo.
export const PHOTO_MAX_SIDE = 1024;
export const PHOTO_TARGET_BYTES = 150 * 1024;

// Si même à basse qualité on dépasse ce plafond (photo très texturée, bruit
// numérique), on refuse plutôt que de laisser passer : une seule photo à 1 Mo
// ruine l'intérêt de la compression pour tout le projet.
export const PHOTO_MAX_BYTES = 400 * 1024;

// Échelle de qualité WebP essayée dans l'ordre. On s'arrête à la première
// passe sous la cible : inutile de dégrader plus que nécessaire.
// 0.82 suffit presque toujours à passer sous 150 Ko en 1024 px.
export const PHOTO_QUALITY_STEPS = [0.82, 0.72, 0.62, 0.5];

// --- Vignette -------------------------------------------------------------
//
// La liste de produits affiche des dizaines de photos à la fois. Servir la
// version 1024 px pour un carré de 80 px gaspille de la bande passante et
// oblige à signer une URL par photo (lib/media.js) au premier rendu.
//
// La vignette est donc stockée EN BASE (colonne jsonb), pas dans le Storage :
//   - la base a 500 Mo gratuits contre 1 Go de Storage partagé et bien plus
//     sollicité ; ~8 Ko par vignette y sont indolores,
//   - la liste s'affiche instantanément, sans aucune signature d'URL,
//   - le mode hors ligne fonctionne (la vignette voyage avec la fiche).
export const THUMB_MAX_SIDE = 200;
export const THUMB_QUALITY = 0.6;
// Au-delà, on jette la vignette et on retombe sur la photo signée : mieux vaut
// une liste un peu plus lente qu'une ligne Postgres obèse.
export const THUMB_MAX_BYTES = 24 * 1024;

// Poids total des photos compressées d'un produit. 16 × 150 Ko = 2,4 Mo,
// marge comprise.
export const MAX_PRODUCT_BYTES = 3 * 1024 * 1024;

// Taille max du fichier d'origine ACCEPTÉ en entrée (avant compression). Au-delà
// c'est probablement une image d'appareil photo pro ou un fichier corrompu : le
// décodage canvas peut faire tomber l'onglet sur mobile.
export const MAX_SOURCE_BYTES = 25 * 1024 * 1024;

// Types acceptés. Tout est ré-encodé en WebP derrière, donc la liste ne
// concerne que ce que `createImageBitmap` sait décoder partout.
// HEIC/HEIF (photos iPhone non converties) est volontairement exclu : Chrome et
// Firefox ne le décodent pas, on préfère un message clair à une image vide.
export const ACCEPTED_PHOTO_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
];

export const NAME_MAX_LENGTH = 60;
export const DESCRIPTION_MAX_LENGTH = 1000;

// Clé de persistance locale. Le préfixe reste `img-studio-` par cohérence avec
// les clés déjà posées (historique, dossiers) : le renommage en Planche n'a pas
// migré les clés existantes.
export const PRODUCTS_STORAGE_KEY = "img-studio-products-v1";
export const PRODUCTS_FORMAT_VERSION = 1;

/* ==========================================================================
   §2. IDENTIFIANTS ET CHEMINS
   ========================================================================== */

// Même forme que les ids générés dans app/page.js : horodatage + suffixe
// aléatoire. Triable naturellement, et sans collision entre deux appareils.
function makeId(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export const newProductId = () => makeId("prd");
export const newPhotoId = () => makeId("pht");

// Un chemin d'objet est un identifiant, pas du texte libre : sans nettoyage, un
// id contenant « ../ » écrirait hors du dossier de l'utilisateur.
// Reprend la logique de `safeSegment` dans app/api/archive/route.js, avec un
// garde en plus : un segment réduit à « . » ou « .. » reste un segment de
// remontée une fois le chemin normalisé, il ne doit donc jamais survivre.
function safeSegment(s) {
  const clean = String(s || "")
    .replace(/[^\w.-]+/g, "_")
    .slice(0, 80);
  return !clean || /^\.+$/.test(clean) ? "x" : clean;
}

/**
 * Chemin Storage d'une photo produit.
 * Le PREMIER segment doit être l'identifiant de l'utilisateur : c'est ce que
 * vérifient les politiques RLS du seau `media` (cf. supabase-storage.sql).
 * @returns {string} `<user_id>/products/<produit>/<photo>.webp`
 */
export function photoStoragePath(userId, productId, photoId, ext = "webp") {
  return `${safeSegment(userId)}/products/${safeSegment(productId)}/${safeSegment(
    photoId
  )}.${safeSegment(ext)}`;
}

/* ==========================================================================
   §3. MODÈLE DE DONNÉES

   Produit :
     {
       id, name, description,
       photos: [Photo],       // l'ordre compte : la 1re est la photo de couverture
       createdAt, updatedAt    // millisecondes epoch
     }

   Photo :
     {
       id,
       path,      // chemin Supabase Storage de la version 1024 px WebP
       thumb,     // dataURL WebP ~200 px, affichage liste (voir §1)
       width,     // dimensions APRÈS compression
       height,
       bytes,     // poids de la version compressée
       createdAt
     }

   `blob` (le binaire à uploader) n'apparaît que dans l'objet renvoyé par la
   préparation navigateur : il n'est ni sérialisé, ni poussé en base. Le code
   appelant l'upload, récupère le chemin, puis le pose dans `path`.
   ========================================================================== */

const str = (v, max) => String(v ?? "").slice(0, max).trim();
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** Crée un produit vide (ou pré-rempli). */
export function createProduct({ id, name = "", description = "", photos = [] } = {}) {
  const now = Date.now();
  return {
    id: id || newProductId(),
    name: str(name, NAME_MAX_LENGTH),
    description: str(description, DESCRIPTION_MAX_LENGTH),
    photos: (photos || []).slice(0, MAX_PHOTOS_PER_PRODUCT).map(normalizePhoto),
    createdAt: now,
    updatedAt: now,
  };
}

/** Normalise une photo venant de n'importe quelle source (base, JSON, upload). */
export function normalizePhoto(p = {}) {
  return {
    id: p.id || newPhotoId(),
    path: p.path || "",
    thumb: p.thumb || "",
    width: num(p.width),
    height: num(p.height),
    bytes: num(p.bytes),
    createdAt: num(p.createdAt) || Date.now(),
  };
}

/** Renomme. Renvoie un NOUVEL objet (immuable : l'état React reste prévisible). */
export function renameProduct(product, name) {
  return { ...product, name: str(name, NAME_MAX_LENGTH), updatedAt: Date.now() };
}

/** Met à jour nom et/ou description. */
export function updateProduct(product, patch = {}) {
  const next = { ...product, updatedAt: Date.now() };
  if (patch.name !== undefined) next.name = str(patch.name, NAME_MAX_LENGTH);
  if (patch.description !== undefined) {
    next.description = str(patch.description, DESCRIPTION_MAX_LENGTH);
  }
  return next;
}

/**
 * Ajoute des photos déjà compressées (issues de §8).
 * Applique les plafonds : nombre et poids total. Ce qui ne passe pas est
 * renvoyé dans `rejected` avec un motif affichable tel quel.
 * @returns {{ product: object, added: object[], rejected: {photo: object, reason: string}[] }}
 */
export function addPhotos(product, photos) {
  const list = [...(product.photos || [])];
  const added = [];
  const rejected = [];
  let total = totalBytes(product);

  for (const raw of photos || []) {
    const photo = normalizePhoto(raw);
    if (list.length >= MAX_PHOTOS_PER_PRODUCT) {
      rejected.push({
        photo,
        reason: `Maximum ${MAX_PHOTOS_PER_PRODUCT} photos par produit.`,
      });
      continue;
    }
    if (photo.bytes > PHOTO_MAX_BYTES) {
      rejected.push({
        photo,
        reason: `Photo trop lourde après compression (${formatBytes(photo.bytes)}).`,
      });
      continue;
    }
    if (total + photo.bytes > MAX_PRODUCT_BYTES) {
      rejected.push({
        photo,
        reason: `Poids total dépassé (max ${formatBytes(MAX_PRODUCT_BYTES)} par produit).`,
      });
      continue;
    }
    // Un même fichier ajouté deux fois n'occupe pas le quota deux fois.
    if (photo.path && list.some((p) => p.path === photo.path)) {
      rejected.push({ photo, reason: "Photo déjà présente." });
      continue;
    }
    list.push(photo);
    added.push(photo);
    total += photo.bytes;
  }

  return {
    product: { ...product, photos: list, updatedAt: Date.now() },
    added,
    rejected,
  };
}

/**
 * Retire une photo.
 * Renvoie aussi le chemin Storage libéré : l'appelant doit le supprimer du seau,
 * sinon l'octet reste facturé au projet alors que plus personne ne le voit.
 * @returns {{ product: object, removedPath: string|null }}
 */
export function removePhoto(product, photoId) {
  const photos = product.photos || [];
  const gone = photos.find((p) => p.id === photoId) || null;
  return {
    product: {
      ...product,
      photos: photos.filter((p) => p.id !== photoId),
      updatedAt: Date.now(),
    },
    removedPath: gone?.path || null,
  };
}

/**
 * Place une photo en tête. La première photo est la couverture, et surtout la
 * PREMIÈRE référence envoyée au modèle : quand un modèle n'accepte qu'une seule
 * référence, c'est elle qui part. L'ordre est donc un réglage, pas un détail.
 */
export function setCoverPhoto(product, photoId) {
  const photos = product.photos || [];
  const target = photos.find((p) => p.id === photoId);
  if (!target) return product;
  return {
    ...product,
    photos: [target, ...photos.filter((p) => p.id !== photoId)],
    updatedAt: Date.now(),
  };
}

/** Déplace une photo à un autre rang (glisser-déposer). */
export function movePhoto(product, photoId, toIndex) {
  const photos = [...(product.photos || [])];
  const from = photos.findIndex((p) => p.id === photoId);
  if (from < 0) return product;
  const [item] = photos.splice(from, 1);
  const to = Math.max(0, Math.min(photos.length, num(toIndex)));
  photos.splice(to, 0, item);
  return { ...product, photos, updatedAt: Date.now() };
}

/* --- Opérations sur la liste de produits --------------------------------- */

/** Insère ou remplace un produit dans la liste. */
export function upsertProduct(products, product) {
  const list = products || [];
  const i = list.findIndex((p) => p.id === product.id);
  if (i < 0) return [product, ...list];
  const next = [...list];
  next[i] = product;
  return next;
}

/**
 * Supprime un produit.
 * Renvoie tous ses chemins Storage : même raison que removePhoto, le seau ne se
 * vide pas tout seul.
 * @returns {{ products: object[], removedPaths: string[] }}
 */
export function removeProduct(products, id) {
  const list = products || [];
  const gone = list.find((p) => p.id === id);
  return {
    products: list.filter((p) => p.id !== id),
    removedPaths: gone ? photoPaths(gone) : [],
  };
}

export function findProduct(products, id) {
  return (products || []).find((p) => p.id === id) || null;
}

/** Tri d'affichage : les plus récemment modifiés d'abord. */
export function sortProducts(products) {
  return [...(products || [])].sort(
    (a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)
  );
}

/* ==========================================================================
   §4. GARDE-FOUS ET VALIDATION (purs — testables sans navigateur)
   ========================================================================== */

/**
 * Un fichier est-il acceptable AVANT décodage ?
 * Vérifié ici plutôt que dans la fonction de compression pour pouvoir afficher
 * le refus immédiatement, sans charger le fichier en mémoire.
 * @param {{type?: string, size?: number, name?: string}} file
 * @returns {{ok: boolean, reason: string}}
 */
export function checkPhotoFile(file) {
  if (!file) return { ok: false, reason: "Aucun fichier." };
  const type = String(file.type || "").toLowerCase();
  const name = String(file.name || "");

  if (/\.(heic|heif)$/i.test(name) || type.includes("heic") || type.includes("heif")) {
    return {
      ok: false,
      reason: "Format HEIC non lisible. Convertis la photo en JPEG ou PNG.",
    };
  }
  if (!type.startsWith("image/")) {
    return { ok: false, reason: "Ce fichier n'est pas une image." };
  }
  if (!ACCEPTED_PHOTO_TYPES.includes(type)) {
    return {
      ok: false,
      reason: "Format non pris en charge (JPEG, PNG, WebP ou AVIF).",
    };
  }
  if (num(file.size) > MAX_SOURCE_BYTES) {
    return {
      ok: false,
      reason: `Fichier trop lourd (max ${formatBytes(MAX_SOURCE_BYTES)}).`,
    };
  }
  return { ok: true, reason: "" };
}

/**
 * Combien de photos peut-on encore ajouter ?
 * @returns {{ok: boolean, remaining: number, reason: string}}
 */
export function canAddPhotos(product, count = 1) {
  const used = (product?.photos || []).length;
  const remaining = Math.max(0, MAX_PHOTOS_PER_PRODUCT - used);
  if (remaining === 0) {
    return {
      ok: false,
      remaining: 0,
      reason: `Ce produit a déjà ${MAX_PHOTOS_PER_PRODUCT} photos, le maximum accepté par les modèles.`,
    };
  }
  if (count > remaining) {
    return {
      ok: false,
      remaining,
      reason: `Il reste ${remaining} emplacement${remaining > 1 ? "s" : ""} sur ce produit.`,
    };
  }
  return { ok: true, remaining, reason: "" };
}

/** Validation d'une fiche avant enregistrement. */
export function validateProduct(product) {
  const errors = [];
  if (!product?.id) errors.push("Identifiant manquant.");
  if (!str(product?.name, NAME_MAX_LENGTH)) errors.push("Donne un nom au produit.");
  if ((product?.photos || []).length > MAX_PHOTOS_PER_PRODUCT) {
    errors.push(`Maximum ${MAX_PHOTOS_PER_PRODUCT} photos par produit.`);
  }
  if (totalBytes(product) > MAX_PRODUCT_BYTES) {
    errors.push(`Poids total dépassé (max ${formatBytes(MAX_PRODUCT_BYTES)}).`);
  }
  return { ok: errors.length === 0, errors };
}

/* ==========================================================================
   §5. LECTURES UTILITAIRES
   ========================================================================== */

/** Poids cumulé des photos d'un produit (octets). */
export function totalBytes(product) {
  return (product?.photos || []).reduce((sum, p) => sum + num(p.bytes), 0);
}

/** Poids cumulé de toute la bibliothèque — à afficher en face du quota. */
export function libraryBytes(products) {
  return (products || []).reduce((sum, p) => sum + totalBytes(p), 0);
}

/** Chemins Storage d'un produit (suppression, signature groupée). */
export function photoPaths(product) {
  return (product?.photos || []).map((p) => p.path).filter(Boolean);
}

/**
 * Tous les chemins d'une liste de produits, sans doublon.
 * Se donne directement à `signPaths()` de lib/media.js.
 */
export function collectProductPaths(products) {
  const set = new Set();
  for (const prod of products || []) {
    for (const path of photoPaths(prod)) set.add(path);
  }
  return [...set];
}

/** Format lisible, pour les messages destinés à l'utilisateur. */
export function formatBytes(bytes) {
  const b = num(bytes);
  if (b < 1024) return `${b} o`;
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} Ko`;
  return `${(b / (1024 * 1024)).toFixed(1)} Mo`.replace(".", ",");
}

/* ==========================================================================
   §6. VERS LA GÉNÉRATION
   ========================================================================== */

/**
 * URL des photos d'un produit, dans la forme attendue comme références de
 * génération : un tableau de chaînes, exactement ce que `buildRequest(model, o)`
 * de lib/models.js consomme via `o.refs`.
 *
 * @param {object} product
 * @param {Record<string,string>} signed  chemin -> URL signée (retour de signPaths)
 * @param {{max?: number}} [opts]  `max` = model.maxRefs ; on tronque ici plutôt
 *                                 que de laisser le modèle refuser la requête.
 * @returns {string[]}
 */
export function productRefUrls(product, signed = {}, opts = {}) {
  const max = Number.isFinite(opts.max) ? opts.max : MAX_PHOTOS_PER_PRODUCT;
  if (max <= 0) return [];
  return (product?.photos || [])
    .map((p) => signed?.[p.path] || "")
    .filter(Boolean)
    .slice(0, max);
}

/**
 * Idem pour plusieurs produits (une mise en scène associant deux articles).
 * On sert d'abord la couverture de CHAQUE produit, puis les angles
 * supplémentaires : avec un modèle limité à 3 références, mieux vaut une photo
 * de chaque produit que trois photos du premier.
 */
export function multiProductRefUrls(products, signed = {}, opts = {}) {
  const max = Number.isFinite(opts.max) ? opts.max : MAX_PHOTOS_PER_PRODUCT;
  if (max <= 0) return [];
  const lists = (products || []).map((p) => productRefUrls(p, signed));
  const out = [];
  for (let rank = 0; out.length < max; rank++) {
    let touched = false;
    for (const list of lists) {
      if (rank < list.length) {
        out.push(list[rank]);
        touched = true;
        if (out.length >= max) break;
      }
    }
    if (!touched) break;
  }
  return out;
}

/**
 * Bloc de texte décrivant le produit, à insérer dans un prompt.
 * La description libre (matières, couleurs, détails à respecter) ne sert à rien
 * si elle reste dans la fiche : les photos donnent la forme, le texte donne ce
 * que la photo rend mal — une teinte exacte, une matière, un logo à préserver.
 */
export function productPromptBlock(product) {
  if (!product) return "";
  const parts = [];
  if (product.name) parts.push(`Produit : ${product.name}.`);
  if (product.description) parts.push(product.description);
  if ((product.photos || []).length) {
    parts.push(
      "Reproduis fidèlement le produit des images de référence : forme, proportions, couleurs, matières, textes et logos inchangés."
    );
  }
  return parts.join(" ");
}

/* ==========================================================================
   §7. SÉRIALISATION ET MAPPING SUPABASE
   ========================================================================== */

/** Forme sérialisable d'un produit (JSON local ET colonnes/jsonb Supabase). */
export function serializeProduct(product) {
  return {
    id: product.id,
    name: product.name || "",
    description: product.description || "",
    photos: (product.photos || []).map((p) => ({
      id: p.id,
      path: p.path || "",
      thumb: p.thumb || "",
      width: num(p.width),
      height: num(p.height),
      bytes: num(p.bytes),
      createdAt: num(p.createdAt),
    })),
    createdAt: num(product.createdAt),
    updatedAt: num(product.updatedAt),
  };
}

/** Relecture tolérante : une fiche partielle vaut mieux qu'un plantage. */
export function deserializeProduct(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = raw.id || newProductId();
  const createdAt = num(raw.createdAt) || Date.now();
  return {
    id,
    name: str(raw.name, NAME_MAX_LENGTH),
    description: str(raw.description, DESCRIPTION_MAX_LENGTH),
    photos: (Array.isArray(raw.photos) ? raw.photos : [])
      .slice(0, MAX_PHOTOS_PER_PRODUCT)
      .map(normalizePhoto),
    createdAt,
    updatedAt: num(raw.updatedAt) || createdAt,
  };
}

/** Charge utile de persistance locale (versionnée : une v2 saura lire la v1). */
export function serializeProducts(products) {
  return {
    v: PRODUCTS_FORMAT_VERSION,
    products: (products || []).map(serializeProduct),
  };
}

/**
 * Relit la charge utile locale. Accepte aussi un tableau nu (format d'avant
 * versionnage) — jamais d'exception : une lecture illisible renvoie `null`,
 * pour que l'appelant distingue « vide » de « cassé » et mette de côté au lieu
 * d'écraser (même piège que `stashCorrupted` dans app/page.js).
 */
export function parseProducts(raw) {
  try {
    const data = typeof raw === "string" ? JSON.parse(raw) : raw;
    const list = Array.isArray(data) ? data : data?.products;
    if (!Array.isArray(list)) return null;
    return list.map(deserializeProduct).filter(Boolean);
  } catch {
    return null;
  }
}

/**
 * Produit -> ligne Supabase. Conventions de lib/sync.js : snake_case côté base,
 * camelCase côté app, dates en ISO, upsert sur (id, user_id).
 * À utiliser dans un futur `pushProducts(userId, products)`.
 */
export function productToRow(userId, product) {
  const s = serializeProduct(product);
  return {
    id: s.id,
    user_id: userId,
    name: s.name,
    description: s.description,
    // jsonb : les photos sont un tout (ordre + vignette + poids), les éclater
    // en table fille imposerait une jointure et une transaction pour un gain nul.
    photos: s.photos,
    created_at: new Date(s.createdAt || Date.now()).toISOString(),
    updated_at: new Date(s.updatedAt || Date.now()).toISOString(),
  };
}

/** Ligne Supabase -> produit. À utiliser dans un futur `pullProducts(userId)`. */
export function productFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: str(row.name, NAME_MAX_LENGTH),
    description: str(row.description, DESCRIPTION_MAX_LENGTH),
    photos: (Array.isArray(row.photos) ? row.photos : [])
      .slice(0, MAX_PHOTOS_PER_PRODUCT)
      .map(normalizePhoto),
    createdAt: row.created_at ? new Date(row.created_at).getTime() : Date.now(),
    updatedAt: row.updated_at
      ? new Date(row.updated_at).getTime()
      : row.created_at
        ? new Date(row.created_at).getTime()
        : Date.now(),
  };
}

/**
 * Fusion locale / distante, par id. Le plus récemment modifié gagne.
 * Sans ce départage, un appareil resté hors ligne réécrirait par-dessus les
 * photos ajoutées ailleurs — même précaution que `mergeFolders` dans sync.js.
 */
export function mergeProducts(local, cloud) {
  const map = new Map();
  for (const p of [...(local || []), ...(cloud || [])]) {
    if (!p?.id) continue;
    const prev = map.get(p.id);
    if (!prev || (p.updatedAt || 0) >= (prev.updatedAt || 0)) map.set(p.id, p);
  }
  return sortProducts([...map.values()]);
}

/* ==========================================================================
   §8. NAVIGATEUR UNIQUEMENT — compression canvas
   --------------------------------------------------------------------------
   Tout ce qui suit touche au DOM (canvas, createImageBitmap, FileReader).
   Le fichier pouvant être importé côté serveur, chaque point d'entrée est gardé
   et échoue proprement au lieu de faire exploser un rendu SSR.
   ========================================================================== */

/** Le module tourne-t-il dans un navigateur capable d'encoder ? */
export function isBrowser() {
  return typeof window !== "undefined" && typeof document !== "undefined";
}

/** Décode un File/Blob en bitmap. Fallback <img> pour les moteurs sans createImageBitmap. */
async function decode(file) {
  if (typeof createImageBitmap === "function") {
    try {
      // `from-image` applique l'orientation EXIF : sans ça, une photo prise en
      // portrait au téléphone arrive couchée et le modèle reproduit un produit
      // de travers.
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      try {
        return await createImageBitmap(file);
      } catch {
        /* on tente le fallback ci-dessous */
      }
    }
  }
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Image illisible."));
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Redessine un bitmap à l'échelle voulue, sans jamais agrandir. */
function scaleToCanvas(bitmap, maxSide) {
  const w = bitmap.width || bitmap.naturalWidth;
  const h = bitmap.height || bitmap.naturalHeight;
  const scale = Math.min(1, maxSide / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext("2d");
  // Un produit détouré sur fond transparent (PNG) deviendrait noir en WebP
  // opaque : on pose du blanc, qui est aussi le fond studio attendu.
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function toBlob(canvas, type, quality) {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * Encode en descendant l'échelle de qualité jusqu'à passer sous la cible.
 * Si le navigateur n'a pas d'encodeur WebP (vieux Safari), il renvoie du PNG :
 * on bascule alors en JPEG, qui reste 5 à 10x plus léger qu'un PNG 1024 px.
 */
async function encodeUnder(canvas, targetBytes) {
  let best = null;
  let mime = "image/webp";

  for (const q of PHOTO_QUALITY_STEPS) {
    const blob = await toBlob(canvas, mime, q);
    if (!blob) break;
    if (mime === "image/webp" && blob.type !== "image/webp") {
      mime = "image/jpeg";
      const jpg = await toBlob(canvas, mime, q);
      if (!jpg) break;
      if (!best || jpg.size < best.size) best = jpg;
      if (jpg.size <= targetBytes) return jpg;
      continue;
    }
    if (!best || blob.size < best.size) best = blob;
    if (blob.size <= targetBytes) return blob;
  }
  return best;
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Lecture impossible."));
    reader.readAsDataURL(blob);
  });
}

/**
 * Compresse UNE photo produit. Cœur du module.
 *
 * Renvoie le binaire à uploader ET la vignette à stocker en base. Le `blob`
 * n'est pas sérialisable : l'appelant l'envoie au Storage, récupère le chemin
 * (`photoStoragePath`) et le pose dans `photo.path` avant d'enregistrer.
 *
 * @param {File|Blob} file
 * @returns {Promise<{photo: object, blob: Blob, mime: string}>}
 */
export async function compressPhoto(file) {
  if (!isBrowser()) {
    throw new Error("compressPhoto ne fonctionne que dans le navigateur.");
  }
  const check = checkPhotoFile(file);
  if (!check.ok) throw new Error(check.reason);

  const bitmap = await decode(file);
  const canvas = scaleToCanvas(bitmap, PHOTO_MAX_SIDE);
  bitmap.close?.();

  const blob = await encodeUnder(canvas, PHOTO_TARGET_BYTES);
  if (!blob) throw new Error("Compression impossible sur ce navigateur.");
  if (blob.size > PHOTO_MAX_BYTES) {
    throw new Error(
      `Photo trop lourde même compressée (${formatBytes(blob.size)}). Réduis-la avant de l'importer.`
    );
  }

  // Vignette : deuxième encodage depuis le bitmap d'origine plutôt que depuis la
  // version 1024 px déjà compressée — recompresser un WebP empile les artefacts.
  let thumb = "";
  try {
    const small = scaleToCanvas(await decode(file), THUMB_MAX_SIDE);
    const tBlob = await toBlob(small, "image/webp", THUMB_QUALITY);
    if (tBlob && tBlob.size <= THUMB_MAX_BYTES) thumb = await blobToDataUrl(tBlob);
  } catch {
    // Pas de vignette : la liste retombera sur la photo signée. Jamais bloquant.
  }

  return {
    photo: normalizePhoto({
      id: newPhotoId(),
      path: "",
      thumb,
      width: canvas.width,
      height: canvas.height,
      bytes: blob.size,
      createdAt: Date.now(),
    }),
    blob,
    mime: blob.type || "image/webp",
  };
}

/**
 * Compresse plusieurs fichiers pour un produit donné, en respectant les
 * plafonds AVANT de travailler (compresser huit photos pour en refuser six est
 * une perte de batterie sur mobile).
 *
 * @returns {Promise<{prepared: {photo, blob, mime}[], rejected: {name: string, reason: string}[]}>}
 */
export async function prepareProductPhotos(product, files) {
  if (!isBrowser()) {
    throw new Error("prepareProductPhotos ne fonctionne que dans le navigateur.");
  }
  const list = Array.from(files || []);
  const prepared = [];
  const rejected = [];

  let slots = MAX_PHOTOS_PER_PRODUCT - (product?.photos || []).length;
  let budget = MAX_PRODUCT_BYTES - totalBytes(product);

  for (const file of list) {
    const name = file?.name || "photo";
    if (slots <= 0) {
      rejected.push({
        name,
        reason: `Maximum ${MAX_PHOTOS_PER_PRODUCT} photos par produit.`,
      });
      continue;
    }
    const check = checkPhotoFile(file);
    if (!check.ok) {
      rejected.push({ name, reason: check.reason });
      continue;
    }
    try {
      const result = await compressPhoto(file);
      if (result.photo.bytes > budget) {
        rejected.push({
          name,
          reason: `Poids total dépassé (max ${formatBytes(MAX_PRODUCT_BYTES)} par produit).`,
        });
        continue;
      }
      prepared.push(result);
      slots--;
      budget -= result.photo.bytes;
    } catch (e) {
      rejected.push({ name, reason: e?.message || "Photo illisible." });
    }
  }

  return { prepared, rejected };
}
