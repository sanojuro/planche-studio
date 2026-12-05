import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { isOwner } from "../../../lib/access";

// Déverrouillage des sections en construction.
//
// Le code est vérifié ICI et non dans le navigateur : écrit côté client, il
// partirait dans le bundle JavaScript et se lirait en quelques secondes.
//
// Le code seul ne suffit pas : on exige aussi que le compte connecté figure
// dans la liste blanche. Un code qui circule ne donne donc rien à qui n'est
// pas le propriétaire.

// Un code par section verrouillée (voir lib/access.js LOCKED_SECTIONS) —
// « workflows » teste encore, code dédié pour ne pas changer celui de
// « bulk » en même temps.
const CODES = {
  bulk: process.env.BUILD_ACCESS_CODE || "0110",
  workflows: process.env.WORKFLOWS_ACCESS_CODE || "2607",
};

// Comparaison à temps constant : une comparaison classique s'arrête au premier
// caractère faux, et la différence de durée laisse deviner le code caractère
// par caractère. Sur quatre chiffres l'attaque est théorique, mais le coût de
// bien faire est nul.
function equalConstantTime(a, b) {
  const x = String(a);
  const y = String(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

export async function POST(req) {
  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Requête invalide." }, { status: 400 });
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();

  if (!url || !anon || !token) {
    return NextResponse.json(
      { error: "Connecte-toi d'abord à ton compte." },
      { status: 401 }
    );
  }

  // On lit l'utilisateur depuis SON jeton : l'email ne vient jamais du corps de
  // la requête, sinon n'importe qui s'annoncerait propriétaire.
  const sb = createClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data?.user) {
    return NextResponse.json({ error: "Session expirée." }, { status: 401 });
  }

  if (!isOwner(data.user)) {
    // Même message que pour un code faux : distinguer les deux cas indiquerait
    // à un curieux qu'il a trouvé le bon code et qu'il ne lui manque que le
    // compte.
    return NextResponse.json({ error: "Code incorrect." }, { status: 403 });
  }

  const section = Object.prototype.hasOwnProperty.call(CODES, body?.section) ? body.section : "bulk";
  if (!equalConstantTime(body?.code, CODES[section])) {
    return NextResponse.json({ error: "Code incorrect." }, { status: 403 });
  }

  return NextResponse.json({ ok: true });
}
