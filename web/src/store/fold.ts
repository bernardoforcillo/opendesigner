/**
 * A text as searches compare it: lower case, without the accents of Latin letters, so "telecharger" finds
 * "Télécharger". The marks of kana stay: in Japanese they make a different sound, not a careless spelling.
 */
export function fold(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC").toLowerCase();
}
