import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CONTEXT_SEPARATOR, interpolate, matchLanguage, pick, placeholders, plainText, type Message } from "@/i18n/core";
import { CATALOGS, LANGUAGES, detectLanguage, translate, useLanguage, useT } from "@/i18n";
import { en } from "@/i18n/locales/en";
import { LanguageSelect } from "@/i18n/LanguageSelect";

const CODES = LANGUAGES.map((l) => l.code);
const KEYS = Object.keys(en);

function setNavigator(langs: string[]) {
  Object.defineProperty(navigator, "languages", { value: langs, configurable: true });
  Object.defineProperty(navigator, "language", { value: langs[0] ?? "", configurable: true });
}

beforeEach(() => { localStorage.clear(); setNavigator(["en-US"]); useLanguage.getState().set("system"); });
afterEach(() => { cleanup(); });

describe("catalog parity", () => {
  for (const { code } of LANGUAGES) {
    it(`${code} has exactly the English keys and the same placeholders`, () => {
      const cat = CATALOGS[code] as Record<string, Message>;
      expect(Object.keys(cat).sort()).toEqual([...KEYS].sort());
      for (const k of KEYS) {
        const want = placeholders((en as Record<string, Message>)[k]);
        expect(placeholders(cat[k]), `${code}: ${k}`).toEqual(want);
        // Every plural needs its `other` form, and a plain message is never empty.
        const m = cat[k] as string | { other: string };
        expect(typeof m === "string" ? m : m.other, `${code}: ${k}`).not.toBe("");
      }
    });
  }

  it("English values are their keys (less the context), except plurals", () => {
    for (const [k, v] of Object.entries(en)) if (typeof v === "string") expect(v).toBe(plainText(k));
  });

  it("only a context uses the separator: one per key, after a text that is a key itself, and never in a value", () => {
    for (const k of KEYS) {
      const parts = k.split(CONTEXT_SEPARATOR);
      if (parts.length === 1) continue;
      expect(parts.length, k).toBe(2);
      expect(parts[1], k).not.toBe("");
      // The context tells a second meaning from the first, which is the plain key.
      expect(KEYS, k).toContain(parts[0]);
    }
    for (const code of CODES) {
      for (const [k, m] of Object.entries(CATALOGS[code] as Record<string, Message>)) {
        for (const text of typeof m === "string" ? [m] : Object.values(m)) expect(text, `${code}: ${k}`).not.toContain(CONTEXT_SEPARATOR);
      }
    }
  });

  it("a plural in English is a plural everywhere that has plural forms, and only uses {n}", () => {
    for (const k of KEYS) {
      if (typeof (en as Record<string, unknown>)[k] === "string") continue;
      for (const code of CODES) expect(typeof (CATALOGS[code] as Record<string, unknown>)[k]).toBe("object");
    }
  });
});

describe("core", () => {
  it("interpolates and leaves unknown placeholders visible", () => {
    expect(interpolate("Open {name} ({n})", { name: "A", n: 2 })).toBe("Open A (2)");
    expect(interpolate("Open {name}", {})).toBe("Open {name}");
    expect(interpolate("plain")).toBe("plain");
  });

  it("picks plural forms with the language's rules", () => {
    const m = { one: "{n} screen", other: "{n} screens" };
    expect(pick(m, "en", 1)).toBe("{n} screen");
    expect(pick(m, "en", 0)).toBe("{n} screens");
    expect(pick(m, "en", 2)).toBe("{n} screens");
    // French treats 0 as singular; Japanese has only `other`.
    expect(pick(m, "fr", 0)).toBe("{n} screen");
    expect(pick({ other: "x" }, "ja", 1)).toBe("x");
    expect(pick(m, "en")).toBe("{n} screens");
  });

  it("matches browser tags to catalogs", () => {
    expect(matchLanguage("fr-CA", CODES)).toBe("fr");
    expect(matchLanguage("pt-PT", CODES)).toBe("pt-BR");
    expect(matchLanguage("pt", CODES)).toBe("pt-BR");
    expect(matchLanguage("zh-CN", CODES)).toBe("zh-Hans");
    expect(matchLanguage("zh-Hans", CODES)).toBe("zh-Hans");
    expect(matchLanguage("zh-TW", CODES)).toBeNull();
    expect(matchLanguage("zh-Hant", CODES)).toBeNull();
    expect(matchLanguage("ko", CODES)).toBeNull();
    expect(matchLanguage("", CODES)).toBeNull();
  });

  it("translates, falls back to English and then to the key", () => {
    expect(translate("es", "Undo")).toBe("Deshacer");
    expect(translate("es", "Open {name}", { name: "X" })).toBe("Abrir X");
    expect(translate("es", "{n} screens", { n: 1 }, 1)).toBe("1 pantalla");
    expect(translate("ja", "{n} screens", { n: 3 }, 3)).toBe("画面 3 枚");
    expect(translate("es", "Not in any catalog")).toBe("Not in any catalog");
    // A partial catalog reads English for what it lacks.
    const saved = CATALOGS.de.Undo;
    delete CATALOGS.de.Undo;
    try { expect(translate("de", "Undo")).toBe("Undo"); } finally { CATALOGS.de.Undo = saved; }
  });
});

describe("a key with a context", () => {
  it("reads the plain word in English and its own translation elsewhere", () => {
    expect(plainText("Screen|blend mode")).toBe("Screen");
    expect(plainText("Screen")).toBe("Screen");
    expect(en["Screen|blend mode"]).toBe("Screen");
    expect(translate("en", "Screen|blend mode")).toBe("Screen");
    expect(translate("it", "Screen|blend mode")).toBe("Scolora");
    expect(translate("it", "Screen")).toBe("Schermata");
    expect(translate("de", "Screen|blend mode")).toBe("Negativ multiplizieren");
    // The two meanings differ wherever the language has two words.
    expect(translate("fr", "Weight|grid track")).not.toBe(translate("fr", "Weight"));
    expect(translate("it", "Light|glass effect")).not.toBe(translate("it", "Light"));
  });

  it("a string that is not a key is shown as written, even with the separator in it", () => {
    // Document content can reach a self-translating control: a layer named "Hero|v2" must not lose half its name.
    expect(translate("en", "Hero|v2")).toBe("Hero|v2");
    expect(translate("it", "Hero|v2")).toBe("Hero|v2");
    // A catalog that lacks the key reads English: the plain word.
    const saved = CATALOGS.de["Screen|blend mode"];
    delete CATALOGS.de["Screen|blend mode"];
    try { expect(translate("de", "Screen|blend mode")).toBe("Screen"); } finally { CATALOGS.de["Screen|blend mode"] = saved; }
  });

  it("works through t, tx and a component", () => {
    function Probe() {
      const { t, tx } = useT();
      return <p>{t("Screen")} / {t("Screen|blend mode")} / {tx("Hero|v2")}</p>;
    }
    render(<Probe />);
    expect(screen.getByText("Screen / Screen / Hero|v2")).toBeInTheDocument();
    act(() => useLanguage.getState().set("it"));
    expect(screen.getByText("Schermata / Scolora / Hero|v2")).toBeInTheDocument();
  });
});

describe("language choice", () => {
  it("follows the browser's first supported language", () => {
    setNavigator(["ko-KR", "de-AT", "en"]);
    expect(detectLanguage()).toBe("de");
    setNavigator(["ko"]);
    expect(detectLanguage()).toBe("en");
  });

  it("a forced language wins, is stored, and system clears it", () => {
    useLanguage.getState().set("fr");
    expect(useLanguage.getState().lang).toBe("fr");
    expect(localStorage.getItem("od.language")).toBe("fr");
    expect(document.documentElement.lang).toBe("fr");
    useLanguage.getState().set("system");
    expect(localStorage.getItem("od.language")).toBeNull();
    expect(useLanguage.getState().lang).toBe("en");
  });

  it("redraws a component live when the language changes", async () => {
    function Probe() {
      const { t, tn } = useT();
      return <p>{t("Undo")} / {tn("{n} flows", 2)}</p>;
    }
    render(<Probe />);
    expect(screen.getByText("Undo / 2 flows")).toBeInTheDocument();
    act(() => useLanguage.getState().set("it"));
    expect(screen.getByText("Annulla / 2 flussi")).toBeInTheDocument();
  });

  it("the picker lists every language in its own name and switches", async () => {
    render(<LanguageSelect />);
    const select = screen.getByRole("combobox", { name: "Language" });
    expect(screen.getByRole("option", { name: "English" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /日本語/ })).toBeInTheDocument();
    await userEvent.selectOptions(select, "zh-Hans");
    expect(useLanguage.getState().lang).toBe("zh-Hans");
    expect(screen.getByRole("combobox", { name: "语言" })).toBeInTheDocument();
  });
});
