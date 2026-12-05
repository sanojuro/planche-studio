// Accès aux sections en construction.
//
// Deux niveaux, qui ne protègent pas la même chose :
//
// 1. Le code chantier — vérifié côté serveur (`/api/access`), donc absent du
//    bundle envoyé au navigateur. C'est un panneau « ne pas entrer » : il
//    empêche la découverte fortuite, pas un utilisateur déterminé.
//
// 2. La liste blanche d'emails — l'appartenance du compte connecté. C'est le
//    vrai filtre : il faut être authentifié auprès de Supabase sous cette
//    adresse.
//
// À quoi ça sert vraiment, et à quoi ça ne sert pas : ces sections dépensent
// les crédits kie.ai de CELUI qui les utilise, avec SA clé. Quelqu'un qui
// forcerait l'interface ne verrait donc que du travail inachevé et ne
// consommerait rien qui ne soit à lui. On protège une finition, pas un secret.

// Les adresses des propriétaires, lues dans la variable d'environnement
// `OWNER_EMAILS` (adresses séparées par des virgules). Elles sont comparées en
// minuscules, donc la casse saisie à l'inscription n'a pas d'importance.
// Variable absente = personne n'est propriétaire (sections verrouillées).
const ALLOWLIST = String(process.env.OWNER_EMAILS || "")
  .split(",")
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);

/**
 * Le compte connecté fait-il partie des propriétaires ?
 * @param {{email?: string} | null | undefined} user session Supabase
 */
export function isOwner(user) {
  const email = String(user?.email || "").trim().toLowerCase();
  return !!email && ALLOWLIST.includes(email);
}

/** Sections verrouillées, par clé de navigation. */
export const LOCKED_SECTIONS = ["bulk", "workflows"];

export function isLocked(section) {
  return LOCKED_SECTIONS.includes(section);
}
