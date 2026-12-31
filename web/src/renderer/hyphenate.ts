// HYPHENATION. Where a word may break across two lines. This is a syllable heuristic for the Latin
// alphabet (English, Italian, Spanish, French, German, ...), not a dictionary of patterns: it finds the
// breaks that follow the common vowel / consonant structure, with the digraphs of each language, and is
// deliberately conservative (never fewer than two letters before the hyphen or three after it, nothing in
// words with digits).

const VOWELS = new Set("aeiouyàáâäãåèéêëìíîïòóôöõùúûüœæ");
// Consonants that stay together: a mute followed by a liquid, and the digraphs.
const LIQUID = ["bl", "br", "cl", "cr", "dr", "fl", "fr", "gl", "gr", "pl", "pr", "tr"];
const CLUSTERS = new Set([...LIQUID, "ch", "gh", "sh", "th", "ph", "wh", "sc", "gn", "qu"]);

interface Rules {
  together: ReadonlySet<string>;
  /** May a word break before two consonants that stay together ("mu-cho")? Not in English, where they often close the syllable ("fath-er"). */
  before: boolean;
  /** s + consonant begins a syllable after another consonant ("in-stead", against the Spanish "ins-tante"). */
  s: boolean;
}
const DEFAULT: Rules = { together: new Set([...CLUSTERS, "ck"]), before: false, s: true };
const BY_LANGUAGE: Record<string, Rules> = {
  es: { together: new Set([...LIQUID, "ch", "ll", "rr"]), before: true, s: false },
  pt: { together: new Set([...LIQUID, "ch", "lh", "nh"]), before: true, s: false },
  fr: { together: new Set([...LIQUID, "vr", "ch", "ph", "th", "gn"]), before: true, s: false },
  de: { together: new Set([...LIQUID, "ch", "ck", "ph", "th", "sch"]), before: true, s: false },
};

const isLetter = (c: string) => /\p{L}/u.test(c);
const isVowel = (c: string) => VOWELS.has(c.toLowerCase());

/**
 * The indices i (0 < i < length) where `word` may be split into word[0..i] + "-" and word[i..]. The punctuation
 * around it, and what an apostrophe joins to it ("dell'arte,"), are not part of what is split. `lang`: the
 * language of the text, when it is known.
 */
export function hyphenPoints(word: string, lang: string | null = null): number[] {
  const all = Array.from(word);
  let from = 0, to = all.length;
  while (from < to && !isLetter(all[from])) from++;
  while (to > from && !isLetter(all[to - 1])) to--;
  for (let i = to - 1; i > from; i--) if (all[i] === "'" || all[i] === "\u2019") { from = i + 1; break; }
  if (from > 0 && all.slice(0, from).some((c) => /[\p{N}/@_-]/u.test(c))) return [];
  const w = all.slice(from, to);
  return (lang === "it" ? italianPoints(w) : pointsOf(w, BY_LANGUAGE[lang ?? ""] ?? DEFAULT)).map((i) => i + from);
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

/** The others: of the consonants between two vowels the last goes with the second, with what stays together with it. */
function pointsOf(w: readonly string[], rules: Rules): number[] {
  if (w.length < 5 || !w.every(isLetter)) return [];
  const low = w.map((c) => c.toLowerCase());
  const points: number[] = [];
  for (let i = 1; i < w.length; i++) {
    if (isVowel(low[i]) || !isVowel(low[i - 1])) continue;
    let next = i;
    while (next < w.length && !isVowel(low[next])) next++;
    if (next === w.length) break;
    const run = low.slice(i, next).join("");
    let keep = 1;
    if (rules.together.has(run.slice(-3))) keep = 3;
    else if (rules.together.has(run.slice(-2))) keep = 2;
    const s = run.length - keep - 1;
    if (rules.s && s > 0 && run[s] === "s" && "ptc".includes(run[s + 1])) keep++;
    if (run.length > 1 && keep >= run.length && !rules.before) continue;
    const at = next - Math.min(keep, run.length);
    if (at >= 2 && w.length - at >= 3) points.push(at);
  }
  return points;
}
