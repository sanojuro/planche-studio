// La clé API vient soit du header x-api-key (réglée dans l'UI, stockée en
// localStorage), soit de .env.local en fallback.
export function getApiKey(req) {
  return req.headers.get("x-api-key")?.trim() || process.env.KIE_API_KEY || "";
}

export const MISSING_KEY_MSG =
  "Clé API manquante : clique sur l'avatar en haut à droite pour coller ta clé kie.ai.";

// Clé Grsai (second fournisseur d'images) : uniquement via le header
// x-grsai-key, pas de repli sur une variable d'environnement — chaque compte
// Planche apporte la sienne.
export function getGrsaiKey(req) {
  return req.headers.get("x-grsai-key")?.trim() || "";
}
