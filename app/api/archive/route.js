import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

// Copie les médias d'une génération dans Supabase Storage.
//
// Pourquoi côté serveur : le navigateur ne peut pas lire les fichiers kie.ai
// (pas d'en-tête CORS), donc le transfert doit passer par ici.
//
// Le client agit toujours sous SA propre identité : on construit un client
// Supabase porteur de son jeton, et ce sont les politiques RLS du seau qui
// autorisent l'écriture. Aucune clé service n'est utilisée — une fuite de
// celle-ci donnerait accès aux fichiers de tous les comptes.

const BUCKET = "media";
// Les vidéos ne sont pas archivées : 10 à 50 Mo pièce contre 1 à 2 Mo pour une
// image, et le quota Storage est partagé par tous les comptes du projet.
// Passer à true suppose un plan payant.
const ARCHIVE_VIDEOS = false;
const MAX_FILE = 50 * 1024 * 1024;
// Plafond par compte. Le quota Storage est facturé par PROJET, pas par
// utilisateur : le Go de l'offre gratuite est partagé par tous les comptes.
// Avec une dizaine d'utilisateurs, un partage équitable donne ~100 Mo chacun,
// soit de l'ordre de 50 à 100 images. C'est la constante à relever si le projet
// passe à une offre payante — et à baisser si le nombre de comptes augmente.
const USER_QUOTA = 100 * 1024 * 1024;

const EXT = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/webm": "webm",
};

function extFor(contentType, url) {
  if (EXT[contentType]) return EXT[contentType];
  const m = /\.([a-z0-9]{2,4})(?:\?|$)/i.exec(url || "");
  return m ? m[1].toLowerCase() : "bin";
}

// Un chemin d'objet est un identifiant, pas du texte libre : tout ce qui vient
// du client y est réduit à un jeu de caractères sûr, sinon un identifiant
// contenant « ../ » ferait écrire hors du dossier de l'utilisateur.
function safeSegment(s) {
  return String(s || "")
    .replace(/[^\w.-]+/g, "_")
    .slice(0, 80) || "x";
}

export async function POST(req) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) {
    return NextResponse.json({ error: "Supabase non configuré." }, { status: 501 });
  }

  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
  if (!token) {
    return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  }

  // Client porteur du jeton de l'utilisateur : RLS s'applique à chaque écriture.
  const sb = createClient(url, anon, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userErr } = await sb.auth.getUser(token);
  const userId = userData?.user?.id;
  if (userErr || !userId) {
    return NextResponse.json({ error: "Session invalide." }, { status: 401 });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Corps JSON invalide." }, { status: 400 });
  }

  const genId = safeSegment(body?.id);
  const urls = Array.isArray(body?.urls) ? body.urls.filter(Boolean) : [];
  const refs = Array.isArray(body?.refs) ? body.refs.filter(Boolean) : [];
  const isVideo = body?.type === "video";

  if (!body?.id || (!urls.length && !refs.length)) {
    return NextResponse.json({ error: "Rien à archiver." }, { status: 400 });
  }

  // Quota : on refuse avant de télécharger quoi que ce soit.
  const { data: usage } = await sb.rpc("media_usage");
  const used = Number(usage?.[0]?.bytes || 0);
  if (used >= USER_QUOTA) {
    return NextResponse.json(
      {
        error: "Quota d'archivage atteint.",
        state: "skipped",
        used,
        quota: USER_QUOTA,
      },
      { status: 507 }
    );
  }

  // Les références sont archivées même pour une vidéo : ce sont des images, et
  // ce sont elles qui cassent le plus vite (3 jours contre 14).
  const jobs = [
    ...(ARCHIVE_VIDEOS || !isVideo
      ? urls.map((u, i) => ({ u, key: "out", i }))
      : []),
    ...refs.map((u, i) => ({ u, key: "ref", i })),
  ];

  const storagePaths = [];
  const refPaths = [];
  let failed = 0;
  // Un seau absent ou un refus RLS ne sont pas des échecs de fichier : c'est
  // l'installation qui n'est pas faite (supabase-storage.sql pas encore joué).
  // Sans cette distinction, la toute première visite marquerait tout
  // l'historique en « failed », définitivement exclu des tentatives suivantes.
  let unconfigured = false;

  for (const job of jobs) {
    try {
      const res = await fetch(job.u);
      if (!res.ok) {
        failed++;
        continue;
      }
      const type = res.headers.get("content-type") || "application/octet-stream";
      const buf = Buffer.from(await res.arrayBuffer());
      if (!buf.length || buf.length > MAX_FILE) {
        failed++;
        continue;
      }

      const path = `${userId}/${genId}/${job.key}-${job.i}.${extFor(type, job.u)}`;
      const { error } = await sb.storage.from(BUCKET).upload(path, buf, {
        contentType: type,
        // Rejouer l'archivage d'une même génération doit être sans effet de
        // bord : on écrase plutôt que d'accumuler des doublons.
        upsert: true,
      });
      if (error) {
        const msg = (error.message || "").toLowerCase();
        if (
          msg.includes("bucket not found") ||
          msg.includes("does not exist") ||
          msg.includes("row-level security") ||
          msg.includes("violates")
        ) {
          unconfigured = true;
          break;
        }
        failed++;
        continue;
      }
      (job.key === "out" ? storagePaths : refPaths).push(path);
    } catch {
      failed++;
    }
  }

  if (unconfigured) {
    // Message volontairement générique : l'outil est multi-utilisateurs, et la
    // plupart des comptes n'ont aucun accès à la base. Leur demander d'exécuter
    // une migration SQL n'aurait aucun sens et exposerait l'infrastructure.
    // Le détail technique part dans les logs serveur, pour l'administrateur.
    console.error(
      "[archive] Seau 'media' absent ou RLS refusé — exécuter supabase-storage.sql."
    );
    return NextResponse.json(
      {
        state: "unconfigured",
        error:
          "La sauvegarde permanente des images n'est pas encore disponible. Tes images restent accessibles quelques jours en attendant.",
      },
      { status: 503 }
    );
  }

  const state = failed === 0 ? "done" : storagePaths.length || refPaths.length ? "partial" : "failed";

  // On n'écrit pas la ligne `generations` ici : le client la pousse déjà de son
  // côté, et deux auteurs pour les mêmes colonnes finiraient par s'écraser
  // l'un l'autre. Le client persiste donc les chemins renvoyés.
  //
  // Perdre la réponse (onglet fermé pendant la copie) ne perd rien : les
  // chemins sont déterministes et l'envoi se fait en `upsert`, donc rejouer
  // l'archivage réécrit les mêmes objets au lieu d'en accumuler.
  return NextResponse.json({ state, storagePaths, refPaths, failed });
}
