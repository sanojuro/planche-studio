import { NextResponse } from "next/server";
import {
  getSupabaseAdmin,
  uploadBuffer,
  verifyUploadSig,
  UPLOAD_LINK_MAX_BYTES,
  UPLOAD_MIME_BY_EXT,
} from "../../../../lib/planche";

// Point d'arrivée des liens créés par l'outil MCP create_upload_url :
//   PUT /api/mcp-upload/<userId>/<exp>/<signature>/<fichier.ext>
// Pas de session ici (c'est un `curl` lancé par l'agent) : la signature HMAC,
// calculée avec la clé kie.ai du compte, tient lieu d'authentification — on
// relit donc cette clé par RPC avant de la vérifier, jamais depuis la requête.
async function recevoir(req, { params }) {
  const { parts = [] } = (await params) || {};
  const [userId, exp, sig, filename] = parts;
  if (parts.length !== 4) return NextResponse.json({ error: "Lien d'envoi invalide." }, { status: 400 });

  const sb = getSupabaseAdmin();
  if (!sb) return NextResponse.json({ error: "Supabase non configuré côté serveur." }, { status: 500 });
  const { data: apiKey } = await sb.rpc("get_kie_api_key", { p_user_id: userId });
  if (!verifyUploadSig(apiKey, userId, exp, sig, filename)) {
    return NextResponse.json({ error: "Lien d'envoi invalide ou expiré — rappelle create_upload_url." }, { status: 403 });
  }

  const mime = UPLOAD_MIME_BY_EXT[filename.split(".").pop().toLowerCase()];
  if (!mime) return NextResponse.json({ error: "Extension non prise en charge." }, { status: 400 });

  const declared = Number(req.headers.get("content-length") || 0);
  if (declared > UPLOAD_LINK_MAX_BYTES) {
    return NextResponse.json({ error: `Fichier trop lourd (${UPLOAD_LINK_MAX_BYTES / 1024 / 1024} Mo max).` }, { status: 413 });
  }
  const buffer = Buffer.from(await req.arrayBuffer());
  if (!buffer.length) return NextResponse.json({ error: "Fichier vide." }, { status: 400 });
  if (buffer.length > UPLOAD_LINK_MAX_BYTES) {
    return NextResponse.json({ error: `Fichier trop lourd (${UPLOAD_LINK_MAX_BYTES / 1024 / 1024} Mo max).` }, { status: 413 });
  }

  try {
    const url = await uploadBuffer(apiKey, buffer, mime, filename);
    return NextResponse.json({ url });
  } catch (e) {
    return NextResponse.json({ error: e.message || "Upload impossible vers kie.ai." }, { status: 502 });
  }
}

export const PUT = recevoir;
export const POST = recevoir;
