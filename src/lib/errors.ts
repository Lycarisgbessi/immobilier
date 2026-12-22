// Erreurs métier : messages destinés à l'utilisateur, codes HTTP maîtrisés.
// À la différence d'une erreur interne (bug, base indisponible), une
// BusinessError est TOUJOURS renvoyée telle quelle au client (message FR).
export class BusinessError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/** Réponse d'erreur appropriée pour une exception métier, sinon null. */
export function businessErrorOf(e: unknown): BusinessError | null {
  return e instanceof BusinessError ? e : null;
}
