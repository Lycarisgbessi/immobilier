// Version de l'application — source unique.
// Le script de publication (scripts/publish-update.cjs) réécrit ce fichier
// avant chaque build : c'est cette valeur qui apparaît dans l'interface et
// dans le manifest du serveur de mises à jour.
export const APP_VERSION = "2026.1.2";

/** Édition courante : "bureau" (local, offline-first) ou "cloud". */
export const APP_EDITION = process.env.DOMAINE_EDITION ?? "bureau";
