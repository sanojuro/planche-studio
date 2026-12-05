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

// Lecture d'avancement pour le canvas (sondage léger tant que la page est
// ouverte) — l'exécution elle-même n'en dépend jamais, elle avance via les
// webhooks kie.ai même onglet fermé (voir app/api/workflow/callback).
export async function GET(req, { params }) {
  const { id } = (await params) || {};
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: "Connecte-toi d'abord." }, { status: 401 });

  const sb = createClient(SUPABASE_URL, SUPABASE_ANON);
  const { data, error } = await sb.rpc("get_workflow_run", { p_id: id });
  const run = data?.[0];
  if (error || !run || run.user_id !== userId) {
    return NextResponse.json({ error: "Run introuvable." }, { status: 404 });
  }

  return NextResponse.json({ id: run.id, workflowId: run.workflow_id, graph: run.graph, rows: run.rows, status: run.status });
}
