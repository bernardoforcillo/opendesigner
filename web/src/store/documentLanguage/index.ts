import type { SceneState } from "@/store/types";

// THE LANGUAGE A FILE SAYS IT IS IN. A screen reader picks its voice by it, an e-reader its hyphens and its
// dictionary. The book's record says it with the three letters booksellers use (ISO 639-2: "ita"); the web, EPUB and
// PDF want the shortest tag there is ("it").

const SHORT: Record<string, string> = {
  ara: "ar", bul: "bg", cat: "ca", ces: "cs", chi: "zh", cze: "cs", dan: "da", deu: "de", dut: "nl", ell: "el", eng: "en", est: "et", eus: "eu",
  baq: "eu", fin: "fi", fra: "fr", fre: "fr", ger: "de", gle: "ga", glg: "gl", gre: "el", heb: "he", hin: "hi", hrv: "hr", hun: "hu", ice: "is",
  ind: "id", isl: "is", ita: "it", jpn: "ja", kor: "ko", lat: "la", lav: "lv", lit: "lt", mlt: "mt", nld: "nl", nor: "no", pol: "pl", por: "pt",
  ron: "ro", rum: "ro", rus: "ru", slk: "sk", slo: "sk", slv: "sl", spa: "es", sqi: "sq", alb: "sq", srp: "sr", swe: "sv", tha: "th", tur: "tr",
  ukr: "uk", vie: "vi", wel: "cy", cym: "cy", zho: "zh",
};

// Twelve languages have two codes: these are the ones booksellers do not use (ISO 639-2/T; ONIX wants /B).
const OTHER_CODE = new Set(["ces", "cym", "deu", "ell", "eus", "fra", "isl", "nld", "ron", "slk", "sqi", "zho"]);
/** The codes of the languages a book can be said to be in, one for each. */
export const BOOK_LANGUAGES: readonly string[] = Object.keys(SHORT).filter((c) => !OTHER_CODE.has(c));

/** "ita" -> "it"; a code without a shorter one, or already short, as it is. */
export const languageTag = (code: string): string => SHORT[code.toLowerCase()] ?? code;

// The small words most sentences have. The ones two languages share are in both: what tells them apart is the rest.
const COMMON: Record<string, string> = {
  en: "the a and of to in is that it was with for his her they this you are from not have had on at as by but be which she he",
  it: "il lo la i gli le un uno una di a da in con su per tra e o ma che è ha non si del della dei delle al alla ai dal dalla nel nella sul sulla sulle sono più come questo anche se era",
  fr: "le la les un une des de du et est dans pour que qui ne pas sur au aux plus avec ce cette se son sa ses il elle en par à mais ou nous vous était",
  de: "der die das den dem des und ist nicht ein eine einen zu von mit sich auf für im in es auch als an war sie er wie aber oder bei nach",
  es: "el la los las un una de del y en que por con para es se su sus al lo no más como pero o a ha era le sin sobre",
  pt: "o a os as um uma de do da dos das e em no na nos que por com para é se ao não mais como mas foi seu sua ou pelo pela",
};
const WORDS = Object.entries(COMMON).map(([lang, words]) => [lang, new Set(words.split(" "))] as const);
const SAMPLE = 20_000;

// Office names a language with its country: the one its own default is for that language.
const COUNTRY: Record<string, string> = {
  en: "US", it: "IT", fr: "FR", de: "DE", es: "ES", pt: "PT", ja: "JP", zh: "CN", nl: "NL", pl: "PL", ru: "RU", sv: "SE", da: "DK", fi: "FI", el: "GR", tr: "TR",
  cs: "CZ", hu: "HU", ro: "RO", uk: "UA", ko: "KR", he: "IL", bg: "BG", hr: "HR", sk: "SK", sl: "SI", ca: "ES", id: "ID", th: "TH", vi: "VN",
};
/** "it" -> "it-IT", the form Office proofreads by. */
export const officeLanguage = (tag: string): string => (COUNTRY[tag] ? `${tag}-${COUNTRY[tag]}` : tag);

/** The language of a text, or null when there is too little of it or it is not clear. */
export function guessLanguage(text: string): string | null {
  const sample = text.slice(0, SAMPLE);
  const words = sample.toLowerCase().match(/\p{L}+/gu) ?? [];
  let letters = 0;
  for (const w of words) letters += w.length;
  if (letters < 60) return null;
  if (/[\u3040-\u9fff]/.test(sample)) {
    const count = (re: RegExp) => sample.match(re)?.length ?? 0;
    if (count(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu) > letters * 0.2) return "ja";
    if (count(/\p{Script=Han}/gu) > letters * 0.6) return "zh";
  }
  let first = { lang: "", n: 0 }, second = first;
  for (const [lang, set] of WORDS) {
    let n = 0;
    for (const w of words) if (set.has(w)) n++;
    if (n > first.n) { second = first; first = { lang, n }; }
    else if (n > second.n) second = { lang, n };
  }
  return first.n >= words.length * 0.2 && first.n >= second.n * 1.25 ? first.lang : null;
}

/** The language of the document: the one its book record gives, else the one most of it is written in, else English. */
export function documentLanguage(scene: Pick<SceneState, "settings" | "nodes">): string {
  const said = scene.settings?.book?.language;
  if (said) return languageTag(said);
  // Paragraph by paragraph: small words are thicker in one language than in another, so over the whole text a
  // template's English pages outweighed a longer chapter in Italian.
  const written = new Map<string, number>();
  let short = "", read = 0;
  for (const n of scene.nodes.values()) {
    if (n.kind !== "text" || !n.text) continue;
    for (const line of n.text.content.split("\n")) {
      if (read > SAMPLE * 10) break;
      read += line.length;
      const lang = guessLanguage(line);
      if (lang) written.set(lang, (written.get(lang) ?? 0) + line.length);
      else if (short.length < SAMPLE) short += line + "\n";
    }
  }
  const most = [...written].sort((a, b) => b[1] - a[1])[0];
  return most?.[0] ?? guessLanguage(short) ?? "en";
}
