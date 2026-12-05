import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const SUPABASE_ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";

async function getUserId(req) {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token || !SUPABASE_URL || !SUPABASE_ANON) return null;
  const sb = createClient(SUPABASE_URL, SUPABASE_ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data?.user) return null;
  return data.user.id;
}

// Historique des runs d'UN workflow (20 derniers) — le panneau « Runs » du
// canvas, ce qui donne un sens concret à "revoir les générations
// précédentes d'un workflow" une fois qu'il en existe.
export async function GET(req) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Connecte-toi d'abord." }, { status: 401 });

  const workflowId = new URL(req.url).searchParams.get("workflowId") || "";
  const sb = createClient(SUPABASE_URL, SUPABASE_ANON);
  const { data, error } = await sb.rpc("list_workflow_runs", { p_user_id: userId, p_workflow_id: workflowId });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ runs: data || [] });
}
