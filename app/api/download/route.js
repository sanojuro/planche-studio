import { NextResponse } from "next/server";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

// Proxy de téléchargement : force un vrai téléchargement (Content-Disposition)
// au lieu de laisser le navigateur ouvrir l'image cross-origin dans un nouvel
// onglet, ce qui est le comportement par défaut d'un <a download> cross-origin.
//
// Protection contre le SSRF — deuxième version.
//
// La première interdisait tout sauf trois domaines. Elle était fausse en
// pratique : kie.ai sert ses fichiers générés depuis un CDN dont le domaine
// n'est documenté nulle part et peut changer. Résultat, elle bloquait des
// téléchargements parfaitement légitimes (« Téléchargement impossible »).
//
// Ce qu'on veut réellement empêcher, ce n'est pas « un domaine inconnu », c'est
// que le serveur atteigne le RÉSEAU INTERNE de l'hébergeur : boucle locale,
// plages privées, et surtout 169.254.169.254, le point d'entrée des métadonnées
// cloud (jetons d'identité). On résout donc le nom et on refuse selon
// l'adresse, ce qui laisse passer n'importe quel CDN public.

const MAX_REDIRECTS = 3;

function estPrivee(ip) {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 || a === 10 || a === 127 ||
      (a === 169 && b === 254) ||            // link-local + métadonnées cloud
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||  // CGNAT
      a >= 224                                // multicast et réservé
    );
  }
  if (v === 6) {
    const s = ip.toLowerCase();
    return (
      s === "::" || s === "::1" ||
      s.startsWith("fc") || s.startsWith("fd") || // unique local
      s.startsWith("fe80") ||                      // link-local
      s.startsWith("::ffff:")                      // IPv4 encapsulée
    );
  }
  return true; // format inconnu : on refuse
}

async function cibleSure(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return { ok: false, raison: "URL invalide." };
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") {
    return { ok: false, raison: "Protocole non autorisé." };
  }
  try {
    // `all: true` : un nom peut résoudre vers plusieurs adresses, il suffit
    // qu'une seule soit interne pour que la requête soit dangereuse.
    const adresses = await lookup(u.hostname, { all: true });
    if (!adresses.length) return { ok: false, raison: "Hôte introuvable." };
    if (adresses.some((a) => estPrivee(a.address))) {
      return { ok: false, raison: "Adresse interne refusée." };
    }
  } catch (e) {
    // ENOTFOUND = le nom n'existe pas. Le reste (EAI_AGAIN, timeout) est un
    // incident de résolution passager : le dire évite d'envoyer l'utilisateur
    // chercher un problème d'URL qui n'existe pas.
    const introuvable = e?.code === "ENOTFOUND" || e?.code === "ENODATA";
    return {
      ok: false,
      raison: introuvable ? "Hôte introuvable." : "Résolution DNS impossible, réessaie.",
    };
  }
  return { ok: true, url: u };
}

export async function GET(req) {
  const { searchParams } = new URL(req.url);
  const url = searchParams.get("url");
  const filename = searchParams.get("filename") || "download";

  if (!url) {
    return NextResponse.json({ error: "URL manquante." }, { status: 400 });
  }

  const verdict = await cibleSure(url);
  if (!verdict.ok) {
    return NextResponse.json({ error: verdict.raison }, { status: 400 });
  }

  try {
    // Les redirections sont suivies à la main : une URL publique qui redirige
    // vers une adresse interne contournerait sinon toute la vérification.
    let courante = verdict.url.toString();
    let upstream = null;
    for (let i = 0; i <= MAX_REDIRECTS; i++) {
      upstream = await fetch(courante, { redirect: "manual" });
      const suivante = upstream.headers.get("location");
      if (upstream.status >= 300 && upstream.status < 400 && suivante) {
        const abs = new URL(suivante, courante).toString();
        const v = await cibleSure(abs);
        if (!v.ok) {
          return NextResponse.json({ error: v.raison }, { status: 400 });
        }
        courante = abs;
        continue;
      }
      break;
    }

    if (upstream && upstream.status >= 300 && upstream.status < 400) {
      return NextResponse.json(
        { error: "Trop de redirections." },
        { status: 502 }
      );
    }

    if (!upstream?.ok || !upstream.body) {
      return NextResponse.json(
        { error: `Fichier introuvable (${upstream?.status ?? "sans réponse"}).` },
        { status: 502 }
      );
    }

    const contentType = upstream.headers.get("content-type") || "application/octet-stream";
    const safeName = filename.replace(/[^\w.\-]+/g, "_").slice(0, 120) || "download";

    return new NextResponse(upstream.body, {
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `attachment; filename="${safeName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return NextResponse.json(
      { error: e.message || "Échec du téléchargement." },
      { status: 502 }
    );
  }
}
