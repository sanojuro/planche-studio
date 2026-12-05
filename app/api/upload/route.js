import { NextResponse } from "next/server";
import { getApiKey, MISSING_KEY_MSG } from "../../../lib/apiKey";

// File Upload API kie.ai — les fichiers hébergés sont supprimés après 3 jours,
// suffisant comme entrée de génération.
const UPLOAD_URLS = [
  "https://api.kie.ai/api/file-stream-upload",
  "https://kieai.redpandaai.co/api/file-stream-upload",
];
const MAX_SIZE = 30 * 1024 * 1024; // 30 Mo (limite kie.ai)

export async function POST(req) {
  const apiKey = getApiKey(req);
  if (!apiKey) {
    return NextResponse.json({ error: MISSING_KEY_MSG }, { status: 401 });
  }

  let file;
  try {
    const formData = await req.formData();
    file = formData.get("file");
  } catch {
    return NextResponse.json({ error: "Requête multipart invalide." }, { status: 400 });
  }

  if (!file || typeof file === "string") {
    return NextResponse.json({ error: "Aucun fichier reçu." }, { status: 400 });
  }
  if (file.size > MAX_SIZE) {
    return NextResponse.json({ error: "Fichier trop lourd (max 30 Mo)." }, { status: 400 });
  }
  if (!file.type.startsWith("image/")) {
    return NextResponse.json({ error: "Seules les images sont acceptées." }, { status: 400 });
  }

  const upstream = new FormData();
  upstream.append("file", file, file.name || "image.png");
  upstream.append("uploadPath", "planche");

  let lastError = "Upload impossible vers kie.ai.";
  for (const url of UPLOAD_URLS) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}` },
        body: upstream,
      });
      const json = await res.json();
      const downloadUrl = json?.data?.downloadUrl || json?.data?.fileUrl;
      if ((json.code === 200 || json.success) && downloadUrl) {
        return NextResponse.json({ url: downloadUrl });
      }
      lastError = json.msg || `Erreur upload (code ${json.code})`;
    } catch (e) {
      lastError = e.message || lastError;
    }
  }

  return NextResponse.json({ error: lastError }, { status: 502 });
}
