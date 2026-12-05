import { NextResponse } from "next/server";
import { getGrsaiKey } from "../../../lib/apiKey";
import { GRSAI_MISSING_KEY_MSG, grsaiCredits } from "../../../lib/grsai";

// Équivalent de /api/credits pour la clé Grsai : sert à la fois de validation
// de la clé (inconnue → 401) et d'affichage du solde.
export async function GET(req) {
  const key = getGrsaiKey(req);
  if (!key) return NextResponse.json({ error: GRSAI_MISSING_KEY_MSG }, { status: 401 });

  const r = await grsaiCredits(key);
  if (r.invalid) return NextResponse.json({ error: "Clé Grsai invalide." }, { status: 401 });
  if (r.error) return NextResponse.json({ error: r.error }, { status: 502 });
  return NextResponse.json({ credits: r.credits, raw: r.raw });
}
