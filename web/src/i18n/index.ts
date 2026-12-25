import { create } from "zustand";
import { firstSupported, interpolate, matchLanguage, pick, type LanguageCode, type Message, type MessageRef, type Vars } from "@/i18n/core";
import { en, type MessageKey } from "@/i18n/locales/en";

export type { LanguageCode, MessageKey, MessageRef, Vars };

// THE LANGUAGE LAYER (docs/localization.md): one catalog per language, a store that
// holds the choice, and `useT()` for components. Like the theme (ui/shell/theme.ts),
// "system" follows the browser and a language forces itself; the choice survives a
// reload, and without localStorage (private window, jsdom) it stays on "system".
// There is no provider to mount: the store is global and every component that
// calls `useT()` redraws when the language changes.
// Only English is part of the first script: every other catalog is its own chunk,
// fetched when its language becomes the one in force (see `loadCatalog`).

export type LanguageChoice = "system" | LanguageCode;

/** The picker's rows. `name` is the language's own name and is never translated. */
export const LANGUAGES: readonly { code: LanguageCode; name: string; draft: boolean }[] = [
  { code: "en", name: "English", draft: false },
  { code: "es", name: "Español", draft: true },
  { code: "fr", name: "Français", draft: true },
  { code: "de", name: "Deutsch", draft: true },
  { code: "it", name: "Italiano", draft: true },
  { code: "pt-BR", name: "Português (Brasil)", draft: true },
  { code: "ja", name: "日本語", draft: true },
  { code: "zh-Hans", name: "简体中文", draft: true },
];

export type Catalog = Partial<Record<string, Message>>;
type LazyCode = Exclude<LanguageCode, "en">;

/**
 * Every catalog by language. Only English is there from the start: another language is empty
 * until `loadCatalog` has fetched it. A missing key reads English, so an empty or partial
 * catalog is safe.
 */
export const CATALOGS: Record<LanguageCode, Catalog> = {
  en, es: {}, fr: {}, de: {}, it: {}, "pt-BR": {}, ja: {}, "zh-Hans": {},
};

// One dynamic import per language, each written out so the bundler cuts one chunk per catalog.
const LOADERS: Record<LazyCode, () => Promise<Catalog>> = {
  es: () => import("@/i18n/locales/es").then((m) => m.es),
  fr: () => import("@/i18n/locales/fr").then((m) => m.fr),
  de: () => import("@/i18n/locales/de").then((m) => m.de),
  it: () => import("@/i18n/locales/it").then((m) => m.it),
  "pt-BR": () => import("@/i18n/locales/pt-BR").then((m) => m.ptBR),
  ja: () => import("@/i18n/locales/ja").then((m) => m.ja),
  "zh-Hans": () => import("@/i18n/locales/zh-Hans").then((m) => m.zhHans),
};

const loaded = new Set<LanguageCode>(["en"]);
const loading = new Map<LanguageCode, Promise<boolean>>();

/** Whether `lang` can be shown right now, without a fetch. */
export const isCatalogLoaded = (lang: LanguageCode): boolean => loaded.has(lang);

/** Installs a catalog. If its language is the one in force, every `useT()` component redraws. */
export function registerCatalog(lang: LanguageCode, catalog: Catalog) {
  CATALOGS[lang] = catalog;
  loaded.add(lang);
  if (useLanguage.getState().lang === lang) useLanguage.setState((s) => ({ revision: s.revision + 1 }));
}

/**
 * Fetches the catalog of `lang` unless it is already here. Never rejects: `false` means the
 * chunk could not be loaded (offline, a deploy that removed it), and a later call tries again.
 */
export function loadCatalog(lang: LanguageCode): Promise<boolean> {
  if (loaded.has(lang) || lang === "en") return Promise.resolve(true);
  let p = loading.get(lang);
  if (!p) {
    p = LOADERS[lang]().then(
      (catalog) => { registerCatalog(lang, catalog); return true; },
      () => false,
    ).finally(() => { loading.delete(lang); });
    loading.set(lang, p);
  }
  return p;
}

/** Loads every catalog. The shared test setup calls it, so that in a test a switch is always synchronous. */
export async function loadAllCatalogs(): Promise<void> {
  await Promise.all(CODES.map(loadCatalog));
}

const CODES = LANGUAGES.map((l) => l.code);
const KEY = "od.language";

function readChoice(): LanguageChoice {
  try {
    const v = localStorage.getItem(KEY);
    return v && matchLanguage(v, CODES) === v ? (v as LanguageCode) : "system";
  } catch { return "system"; }
}

/** The language "system" means: the first browser language that has a catalog, else English. */
export function detectLanguage(): LanguageCode {
  const prefs = typeof navigator === "undefined" ? [] : navigator.languages?.length ? navigator.languages : [navigator.language ?? ""];
  return firstSupported(prefs, CODES) ?? "en";
}

const resolve = (c: LanguageChoice): LanguageCode => (c === "system" ? detectLanguage() : c);

function apply(lang: LanguageCode) {
  if (typeof document !== "undefined") document.documentElement.lang = lang;
}

export const useLanguage = create<{
  choice: LanguageChoice;
  /** The language in force (the choice, or what "system" resolved to). */
  lang: LanguageCode;
  /** Goes up when the catalog of the language in force arrives, so `useT()` redraws out of the English fallback. */
  revision: number;
  /** The choice being fetched, while its catalog is on the way: the picker shows it and says it is busy. */
  pending: LanguageChoice | null;
  /**
   * Switches at once when the catalog is loaded. Otherwise fetches it first and switches when it
   * arrives; if the fetch fails, or another choice was made meanwhile, nothing changes.
   */
  set: (c: LanguageChoice) => void;
}>((set) => {
  const choice = readChoice();
  let request = 0;
  return {
    choice,
    lang: resolve(choice),
    revision: 0,
    pending: null,
    set: (c) => {
      const lang = resolve(c);
      const turn = ++request;
      const commit = () => {
        try { if (c === "system") localStorage.removeItem(KEY); else localStorage.setItem(KEY, c); } catch { /* no storage */ }
        apply(lang);
        set({ choice: c, lang, pending: null });
      };
      if (loaded.has(lang)) commit();
      else {
        set({ pending: c });
        void loadCatalog(lang).then((ok) => {
          if (turn !== request) return;
          if (ok) commit(); else set({ pending: null });
        });
      }
    },
  };
});

/**
 * To be called once at startup, next to initTheme(): sets <html lang> and resolves when the
 * catalog of the language in force is here, so the first paint is already translated. Never
 * rejects: if the catalog cannot be fetched the interface starts in English (the stored choice
 * is kept, so the next visit tries again).
 */
export async function initLanguage(timeoutMs = STARTUP_WAIT_MS): Promise<void> {
  const { lang } = useLanguage.getState();
  apply(lang);
  const settled = loadCatalog(lang).then((ok) => {
    if (ok || useLanguage.getState().lang !== lang) return;
    apply("en");
    useLanguage.setState({ lang: "en" });
  });
  // A request that hangs must not hold the first paint: past the wait the page draws in English
  // and redraws by itself when the catalog arrives (the store's revision).
  await Promise.race([settled, new Promise<void>((done) => setTimeout(done, timeoutMs))]);
}

/** How long the first paint waits for the catalog of the language in force. */
export const STARTUP_WAIT_MS = 3000;

/**
 * Translates `key` into `lang`: the catalog's text, else the English one, else the string exactly as
 * written (it is not a key: document content keeps every character). A catalog that is not loaded
 * yet has no text, so it reads English.
 */
export function translate(lang: LanguageCode, key: string, vars?: Vars, count?: number): string {
  const m = CATALOGS[lang][key] ?? CATALOGS.en[key];
  return interpolate(m === undefined ? key : pick(m, lang, count), vars);
}

export interface Translator {
  lang: LanguageCode;
  /** A literal key, checked by the compiler against the English catalog. */
  t: (key: MessageKey, vars?: Vars) => string;
  /** A plural key: `count` picks the form and fills `{n}`. */
  tn: (key: MessageKey, count: number, vars?: Vars) => string;
  /** A key only known at run time (a label passed down as a prop); an unknown one shows as written. */
  tx: (key: string, vars?: Vars) => string;
}

export function translator(lang: LanguageCode): Translator {
  return {
    lang,
    t: (key, vars) => translate(lang, key, vars),
    tn: (key, count, vars) => translate(lang, key, { n: count, ...vars }, count),
    tx: (key, vars) => translate(lang, key, vars),
  };
}

/** The text of a message a module handed over as key and values (a pipeline hint, a readiness detail). */
export function refText(tr: Translator, m: MessageRef): string {
  return m.plural ? tr.tn(m.key as MessageKey, Number(m.args?.n ?? 0), m.args) : tr.tx(m.key, m.args);
}

/** For components: the translator of the language in force, redrawn on a switch. */
export function useT(): Translator {
  const lang = useLanguage((s) => s.lang);
  useLanguage((s) => s.revision);
  return translator(lang);
}

/** For code outside React (a notice, a menu action): the translator right now. */
export function currentT(): Translator {
  return translator(useLanguage.getState().lang);
}
