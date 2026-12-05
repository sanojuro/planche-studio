import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import crypto from "crypto";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";

export async function POST(req) {
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    return NextResponse.json({ error: "Supabase non configuré" }, { status: 500 });
  }

  const authHeader = req.headers.get("authorization") || "";
  const jwt = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!jwt) {
    return NextResponse.json({ error: "Non authentifié" }, { status: 401 });
  }

  const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });

  const { data: { user }, error } = await sb.auth.getUser(jwt);
  if (error || !user) {
    return NextResponse.json({ error: "Session invalide" }, { status: 401 });
  }

  const token = `img_${crypto.randomBytes(24).toString("hex")}`;

  // `upsert`, pas `update`. Sur une ligne absente — le déclencheur
  // `on_auth_user_created` n'a peut-être jamais tourné sur ce compte —
  // un `update` ne renvoie AUCUNE erreur : Supabase l'accepte comme
  // « zéro ligne touchée ». La route répondait donc `{ token }` comme si
  // tout allait bien, l'interface affichait le jeton comme valide, et le
  // MCP échouait indéfiniment ensuite : le jeton montré à l'utilisateur
  // n'avait jamais été écrit en base, quel que soit le nombre de fois où
  // il le régénérait.
  const { error: upsertError } = await sb
    .from("user_settings")
    .upsert(
      { id: user.id, mcp_token: token, updated_at: new Date().toISOString() },
      { onConflict: "id" }
    );

  if (upsertError) {
    return NextResponse.json({ error: "Impossible de générer le token" }, { status: 500 });
  }

  return NextResponse.json({ token });
}
