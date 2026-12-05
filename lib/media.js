import { supabase } from "./supabase";

// Résolution des médias archivés.
//
// Le seau est privé : chaque affichage réclame une URL signée, qui expire. Sans
// cache, faire défiler la galerie déclencherait une signature par vignette et
// par rendu. On garde donc les URL en mémoire et en localStorage.
//
// La marge de sécurité évite le cas pénible : une URL encore « valide » à la
// milliseconde où on la lit, mais expirée le temps que l'image se charge.

const BUCKET = "media";
const TTL = 60 * 60 * 4; // 4 h de validité demandée à Supabase
const MARGIN = 1000 * 60 * 10; // on la jette 10 min avant l'échéance réelle
const STORE_KEY = "img-studio:signed-urls";

// Cache mémoire : source de vérité pendant la session.
const mem = new Map(); // path -> { url, exp }
// Requêtes en vol, pour que dix vignettes montées en même temps ne déclenchent
// pas dix signatures du même chemin.
const inflight = new Map(); // path -> Promise<string|null>

let restored = false;

function restore() {
  if (restored || typeof localStorage === "undefined") return;
  restored = true;
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
    const now = Date.now();
    for (const [path, entry] of Object.entries(raw)) {
      if (entry?.url && entry.exp > now + MARGIN) mem.set(path, entry);
    }
  } catch {
    // Cache illisible : on repart de zéro, ce n'est jamais bloquant.
  }
}

let persistTimer = null;
function persist() {
  if (typeof localStorage === "undefined") return;
  // Le défilement peut résoudre des dizaines de chemins d'affilée ; on
  // sérialise une seule fois en fin de rafale.
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(mem)));
    } catch {
      // Quota localStorage plein : on purge, le cache mémoire suffit.
      try {
        localStorage.removeItem(STORE_KEY);
      } catch {}
    }
  }, 400);
}

function fresh(path) {
  const hit = mem.get(path);
  return hit && hit.exp > Date.now() + MARGIN ? hit.url : null;
}

function remember(path, url) {
  mem.set(path, { url, exp: Date.now() + TTL * 1000 });
  persist();
}

/**
 * Signe plusieurs chemins d'un coup. Les chemins déjà en cache ne repartent pas
 * sur le réseau.
 * @param {string[]} paths
 * @returns {Promise<Record<string, string>>} chemin -> URL signée
 */
export async function signPaths(paths) {
  restore();
  const out = {};
  const todo = [];

  for (const p of paths || []) {
    if (!p) continue;
    const hit = fresh(p);
    if (hit) out[p] = hit;
    else if (!todo.includes(p)) todo.push(p);
  }

  if (!todo.length || !supabase) return out;

  // On regroupe les chemins non résolus, y compris ceux déjà en vol : attendre
  // une promesse existante coûte moins qu'une seconde signature.
  const pending = todo.filter((p) => inflight.has(p));
  const toSign = todo.filter((p) => !inflight.has(p));

  let batch = null;
  if (toSign.length) {
    batch = supabase.storage
      .from(BUCKET)
      .createSignedUrls(toSign, TTL)
      .then(({ data }) => {
        const map = {};
        for (const row of data || []) {
          if (row?.signedUrl && row?.path) {
            remember(row.path, row.signedUrl);
            map[row.path] = row.signedUrl;
          }
        }
        return map;
      })
      .catch(() => ({}))
      .finally(() => {
        for (const p of toSign) inflight.delete(p);
      });

    for (const p of toSign) {
      inflight.set(
        p,
        batch.then((m) => m[p] || null)
      );
    }
  }

  const results = await Promise.all([
    batch || Promise.resolve({}),
    ...pending.map((p) => inflight.get(p).then((url) => ({ [p]: url }))),
  ]);
  for (const r of results) {
    for (const [k, v] of Object.entries(r || {})) if (v) out[k] = v;
  }
  return out;
}

/** Signe un seul chemin. */
export async function signPath(path) {
  if (!path) return null;
  const map = await signPaths([path]);
  return map[path] || null;
}

/**
 * URL d'affichage d'une génération : la copie archivée si elle existe, sinon
 * l'URL kie.ai d'origine — encore valide les premiers jours, ce qui laisse le
 * temps à l'archivage de se faire sans écran vide.
 */
export function displayUrls(item, signed) {
  const paths = item?.storagePaths || [];
  const originals = item?.urls || [];
  if (!paths.length) return originals;
  return paths.map((p, i) => signed?.[p] || originals[i]).filter(Boolean);
}

/** Idem pour les images de référence. */
export function displayRefs(item, signed) {
  const paths = item?.refPaths || [];
  const originals = item?.refs || [];
  if (!paths.length) return originals;
  return paths.map((p, i) => signed?.[p] || originals[i]).filter(Boolean);
}

/** Tous les chemins archivés d'une liste de générations, sans doublon. */
export function collectPaths(items) {
  const set = new Set();
  for (const it of items || []) {
    for (const p of it?.storagePaths || []) set.add(p);
    for (const p of it?.refPaths || []) set.add(p);
  }
  return [...set];
}

/** Vide le cache d'URL signées (déconnexion : elles ne valent plus rien). */
export function clearSignedCache() {
  mem.clear();
  inflight.clear();
  try {
    localStorage.removeItem(STORE_KEY);
  } catch {}
}

/**
 * Supprime définitivement des objets du seau.
 *
 * Sans cet appel, effacer une génération ne retirait que sa ligne en base : les
 * fichiers restaient dans le seau, comptés par `media_usage()` et facturés au
 * projet. Le quota se remplissait donc de manière irréversible — et le message
 * « fais de la place » était faux, puisque rien ne libérait quoi que ce soit.
 *
 * Les politiques RLS du seau limitent déjà la suppression au dossier de
 * l'utilisateur : un chemin d'autrui est refusé côté serveur.
 */
export async function removeStored(paths) {
  const liste = (paths || []).filter(Boolean);
  if (!liste.length || !supabase) return;
  try {
    await supabase.storage.from(BUCKET).remove(liste);
  } catch {
    // Un échec ne doit pas empêcher la suppression côté interface : l'objet
    // restera orphelin, ce qui est moins grave que de bloquer l'utilisateur.
  }
  for (const p of liste) {
    mem.delete(p);
    inflight.delete(p);
  }
  persist();
}
