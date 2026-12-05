import { NextResponse } from "next/server";
import { getApiKey, MISSING_KEY_MSG } from "../../../lib/apiKey";

const CREDITS_URL = "https://api.kie.ai/api/v1/chat/credit";

export async function GET(req) {
  const apiKey = getApiKey(req);
  if (!apiKey) {
    return NextResponse.json({ error: MISSING_KEY_MSG }, { status: 401 });
  }

  try {
    const res = await fetch(CREDITS_URL, {
      headers: { Authorization: `Bearer ${apiKey}` },
      cache: "no-store",
    });
    const json = await res.json();
    if (json.code === 200) {
      return NextResponse.json({ credits: Number(json.data) || 0 });
    }
    if (json.code === 401) {
      return NextResponse.json({ error: "Clé API invalide." }, { status: 401 });
    }
    return NextResponse.json({ error: json.msg || "Erreur kie.ai" }, { status: 502 });
  } catch (e) {
    return NextResponse.json({ error: e.message || "Erreur réseau" }, { status: 502 });
  }
}
