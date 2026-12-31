// HYPHENATION. Where a word may break across two lines. This is a syllable heuristic for the Latin
// alphabet (English, Italian, Spanish, French, German, ...), not a dictionary of patterns: it finds the
// breaks that follow the common vowel / consonant structure and is deliberately conservative (never fewer
// than two letters before the hyphen or three after it, nothing in words with digits or punctuation).

const VOWELS = new Set("aeiouyàáâäãåèéêëìíîïòóôöõùúûüœæ");
// Consonant pairs that stay together (a mute followed by a liquid, and digraphs).
const CLUSTERS = new Set(["bl", "br", "cl", "cr", "dr", "fl", "fr", "gl", "gr", "pl", "pr", "tr", "ch", "gh", "sh", "th", "ph", "wh", "sc", "gn", "qu"]);

const isLetter = (c: string) => /\p{L}/u.test(c);
const isVowel = (c: string) => VOWELS.has(c.toLowerCase());

/**
 * The indices i (0 < i < length) where `word` may be split into word[0..i] + "-" and word[i..]. The punctuation
 * around it, and what an apostrophe joins to it ("dell'arte,"), are not part of what is split. `lang`: the
 * language of the text, when it is known ("it" has rules of its own).
 */
export function hyphenPoints(word: string, lang: string | null = null): number[] {
  const all = Array.from(word);
  let from = 0, to = all.length;
  while (from < to && !isLetter(all[from])) from++;
  while (to > from && !isLetter(all[to - 1])) to--;
  for (let i = to - 1; i > from; i--) if (all[i] === "'" || all[i] === "\u2019") { from = i + 1; break; }
  if (from > 0 && all.slice(0, from).some((c) => /[\p{N}/@_-]/u.test(c))) return [];
  const w = all.slice(from, to);
  return (lang === "it" ? italianPoints(w) : pointsOf(w)).map((i) => i + from);
}

/** Italian: a consonant goes with the vowel after it, and so do s + consonant ("que-sto") and the groups a word may begin with ("fi-glio", "ma-dre"). */
function italianPoints(w: readonly string[]): number[] {
  if (w.length < 5 || !w.every(isLetter)) return [];
  const low = w.map((c) => c.toLowerCase());
  // The u of "qu" is part of the consonant.
  const v = low.map((c, i) => isVowel(c) && !(c === "u" && low[i - 1] === "q"));
  const points: number[] = [];
  for (let i = 1; i < w.length; i++) {
    if (v[i] || !v[i - 1]) continue;
    let next = i;
    while (next < w.length && !v[next]) next++;
    if (next === w.length) break;
    const together = next - i === 1 || (low[i] === "s" && low[i + 1] !== "s") || CLUSTERS.has(low[i] + low[i + 1]);
    const at = together ? i : i + 1;
    if (at >= 2 && w.length - at >= 3) points.push(at);
  }
  return points;
}

function pointsOf(w: readonly string[]): number[] {
  if (w.length < 5 || !w.every(isLetter)) return [];
  const points: number[] = [];
  const v = w.map(isVowel);
  for (let i = 2; i <= w.length - 3; i++) {
    // V | C V: a consonant between two vowels goes with the second.
    if (v[i - 1] && !v[i] && v[i + 1]) { points.push(i); continue; }
    // C | C: between two consonants -- always when they are the same letter, otherwise unless they form a
    // cluster that stays together -- as long as there is a vowel on each side.
    if (!v[i - 1] && !v[i] && v.slice(0, i).some(Boolean) && v.slice(i).some(Boolean)) {
      const same = w[i - 1].toLowerCase() === w[i].toLowerCase();
      if (same || !CLUSTERS.has((w[i - 1] + w[i]).toLowerCase())) points.push(i);
    }
  }
  return points;
}
