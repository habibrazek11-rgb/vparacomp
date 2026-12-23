/**
 * Plain-French reason for a database connection failure, safe to show on a
 * page: never the URL, user name or password, only what to fix.
 */
export function explainDbError(message: string | undefined): string | null {
  if (!message) return null;
  const m = message.toLowerCase();
  if (/(127\.0\.0\.1|localhost|::1)/.test(m) && /econnrefused|connect/.test(m))
    return "DATABASE_URL pointe vers un ordinateur local (127.0.0.1). Sur l’hébergement, mettez l’adresse Neon de la base vparacomp.";
  if (m.includes("password authentication failed")) return "Mot de passe refusé : vérifiez l’utilisateur et le mot de passe dans DATABASE_URL.";
  if (/database .* does not exist/.test(m)) return "La base indiquée dans DATABASE_URL n’existe pas (le nom après le dernier « / » doit être vparacomp).";
  if (m.includes("insecure") || m.includes("ssl") || m.includes("tls")) return "Connexion chiffrée requise : mettez DATABASE_SSL=require (ou supprimez DATABASE_SSL).";
  if (m.includes("enotfound") || m.includes("getaddrinfo")) return "Adresse du serveur introuvable : vérifiez l’hôte dans DATABASE_URL.";
  if (m.includes("timeout") || m.includes("etimedout")) return "Le serveur de base de données ne répond pas (délai dépassé). Réessayez ; s’il persiste, vérifiez DATABASE_URL.";
  if (/relation .* does not exist/.test(m)) return "Les tables n’existent pas dans cette base : lancez « npm run db:migrate » sur elle.";
  return null;
}
