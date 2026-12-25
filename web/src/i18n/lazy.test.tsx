import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";

// CATALOGS ON DEMAND (docs/localization.md): only English is in the first script, every other
// catalog is fetched when its language is chosen. The shared setup preloads them all, so each
// test here takes a FRESH copy of `@/i18n` (English only) and puts a catalog it controls in
// place of the Italian chunk: one that arrives when the test says so, or that fails.

type I18n = typeof import("@/i18n");

const IT = { Undo: "Annulla", Redo: "Ripeti" };

/** A fresh `@/i18n` whose Italian chunk resolves or rejects when the test calls `arrive` / `fail`. */
async function fresh(): Promise<{ i18n: I18n; arrive: () => void; fail: () => void; fetches: () => number }> {
  let arrive = () => {};
  let fail = () => {};
  let fetches = 0;
  vi.resetModules();
  vi.doMock("@/i18n/locales/it", () => {
    fetches++;
    return new Promise((resolve, reject) => {
      arrive = () => resolve({ it: IT });
      fail = () => reject(new Error("chunk not found"));
    });
  });
  const i18n = await import("@/i18n");
  return { i18n, arrive: () => arrive(), fail: () => fail(), fetches: () => fetches };
}

/** Lets the pending import and what hangs from it settle. */
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

function setNavigator(langs: string[]) {
  Object.defineProperty(navigator, "languages", { value: langs, configurable: true });
  Object.defineProperty(navigator, "language", { value: langs[0] ?? "", configurable: true });
}

beforeEach(() => { localStorage.clear(); setNavigator(["en-US"]); document.documentElement.lang = ""; });
afterEach(() => { cleanup(); vi.doUnmock("@/i18n/locales/it"); vi.resetModules(); localStorage.clear(); });

describe("catalogs on demand", () => {
  it("starts with English only, and a language that is not loaded reads English", async () => {
    const { i18n } = await fresh();
    expect(i18n.isCatalogLoaded("en")).toBe(true);
    expect(i18n.isCatalogLoaded("it")).toBe(false);
    expect(i18n.CATALOGS.it).toEqual({});
    expect(i18n.translate("it", "Undo")).toBe("Undo");
    expect(i18n.translate("it", "{n} screens", { n: 1 }, 1)).toBe("1 screen");
    expect(i18n.translate("it", "Screen|blend mode")).toBe("Screen");
  });

  it("a switch to a language that is not loaded waits for its catalog, then redraws", async () => {
    const { i18n, arrive } = await fresh();
    function Probe() {
      const { t, lang } = i18n.useT();
      return <p>{lang}: {t("Undo")}</p>;
    }
    render(<Probe />);
    act(() => i18n.useLanguage.getState().set("it"));
    // Nothing moves until the chunk is here: not the language, not the stored choice.
    await settle();
    expect(screen.getByText("en: Undo")).toBeInTheDocument();
    expect(i18n.useLanguage.getState().choice).toBe("system");
    expect(localStorage.getItem("od.language")).toBeNull();
    expect(i18n.currentT().t("Undo")).toBe("Undo");

    arrive();
    await settle();
    expect(screen.getByText("it: Annulla")).toBeInTheDocument();
    expect(i18n.useLanguage.getState()).toMatchObject({ choice: "it", lang: "it" });
    expect(localStorage.getItem("od.language")).toBe("it");
    expect(document.documentElement.lang).toBe("it");
    expect(i18n.currentT().t("Undo")).toBe("Annulla");
  });

  it("the language in force falls back to English until its catalog arrives, then redraws", async () => {
    // The stored choice makes Italian the language in force before anything is fetched: what startup sees.
    localStorage.setItem("od.language", "it");
    const { i18n, arrive } = await fresh();
    expect(i18n.useLanguage.getState().lang).toBe("it");
    function Probe() {
      const { t } = i18n.useT();
      return <p>{t("Undo")}</p>;
    }
    render(<Probe />);
    expect(screen.getByText("Undo")).toBeInTheDocument();
    expect(i18n.currentT().t("Undo")).toBe("Undo");

    let ready = false;
    void i18n.initLanguage().then(() => { ready = true; });
    await settle();
    expect(ready).toBe(false);
    expect(document.documentElement.lang).toBe("it");

    arrive();
    await settle();
    expect(ready).toBe(true);
    expect(screen.getByText("Annulla")).toBeInTheDocument();
  });

  it("the picker shows the choice as busy while its catalog is on the way, and settles when it arrives or fails", async () => {
    const { i18n, arrive } = await fresh();
    const { LanguageSelect } = await import("@/i18n/LanguageSelect");
    render(<LanguageSelect />);
    const select = screen.getByRole("combobox") as HTMLSelectElement;
    act(() => i18n.useLanguage.getState().set("it"));
    expect(select.value).toBe("it");
    expect(select).toHaveAttribute("aria-busy", "true");
    expect(i18n.useLanguage.getState().lang).toBe("en");
    await settle();
    arrive();
    await settle();
    expect(select.value).toBe("it");
    expect(select).not.toHaveAttribute("aria-busy");
    expect(i18n.useLanguage.getState().lang).toBe("it");
  });

  it("a choice whose catalog cannot be fetched goes back to the language in force", async () => {
    const { i18n, fail } = await fresh();
    const { LanguageSelect } = await import("@/i18n/LanguageSelect");
    render(<LanguageSelect />);
    const select = screen.getByRole("combobox") as HTMLSelectElement;
    act(() => i18n.useLanguage.getState().set("it"));
    await settle();
    fail();
    await settle();
    expect(select.value).toBe("system");
    expect(select).not.toHaveAttribute("aria-busy");
  });

  it("a catalog that hangs does not hold the first paint: startup goes on in English and redraws on arrival", async () => {
    localStorage.setItem("od.language", "it");
    const { i18n, arrive } = await fresh();
    function Probe() {
      const { t } = i18n.useT();
      return <p>{t("Undo")}</p>;
    }
    let ready = false;
    void i18n.initLanguage(20).then(() => { ready = true; });
    await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
    expect(ready).toBe(true);
    render(<Probe />);
    expect(screen.getByText("Undo")).toBeInTheDocument();
    arrive();
    await settle();
    expect(screen.getByText("Annulla")).toBeInTheDocument();
  });

  it("a failed load keeps the previous language, and a later switch tries again", async () => {
    const { i18n, arrive, fail, fetches } = await fresh();
    i18n.registerCatalog("es", { Undo: "Deshacer" });
    i18n.useLanguage.getState().set("es");
    function Probe() {
      const { t } = i18n.useT();
      return <p>{t("Undo")}</p>;
    }
    render(<Probe />);
    expect(screen.getByText("Deshacer")).toBeInTheDocument();

    act(() => i18n.useLanguage.getState().set("it"));
    await settle();
    fail();
    await settle();
    expect(i18n.useLanguage.getState()).toMatchObject({ choice: "es", lang: "es" });
    expect(localStorage.getItem("od.language")).toBe("es");
    expect(document.documentElement.lang).toBe("es");
    expect(screen.getByText("Deshacer")).toBeInTheDocument();
    expect(i18n.isCatalogLoaded("it")).toBe(false);

    // The failure is not remembered: choosing the language again fetches again.
    act(() => i18n.useLanguage.getState().set("it"));
    await settle();
    expect(fetches()).toBe(2);
    arrive();
    await settle();
    expect(i18n.useLanguage.getState()).toMatchObject({ choice: "it", lang: "it" });
    expect(screen.getByText("Annulla")).toBeInTheDocument();
  });

  it("a failed load at startup shows English and keeps the stored choice", async () => {
    localStorage.setItem("od.language", "it");
    const { i18n, fail } = await fresh();
    const started = i18n.initLanguage();
    await settle();
    fail();
    await expect(started).resolves.toBeUndefined();
    expect(i18n.useLanguage.getState()).toMatchObject({ choice: "it", lang: "en" });
    expect(document.documentElement.lang).toBe("en");
    expect(localStorage.getItem("od.language")).toBe("it");
  });

  it("an already loaded language switches synchronously", async () => {
    const { i18n, fetches } = await fresh();
    i18n.registerCatalog("it", IT);
    function Probe() {
      const { t } = i18n.useT();
      return <p>{t("Undo")}</p>;
    }
    render(<Probe />);
    act(() => i18n.useLanguage.getState().set("it"));
    // No await: the state and the screen have changed by the time `set` returns.
    expect(i18n.useLanguage.getState()).toMatchObject({ choice: "it", lang: "it" });
    expect(localStorage.getItem("od.language")).toBe("it");
    expect(screen.getByText("Annulla")).toBeInTheDocument();
    expect(fetches()).toBe(0);
  });

  it("a choice made while a catalog is on its way wins over it", async () => {
    const { i18n, arrive } = await fresh();
    i18n.registerCatalog("es", { Undo: "Deshacer" });
    i18n.useLanguage.getState().set("it");
    i18n.useLanguage.getState().set("es");
    expect(i18n.useLanguage.getState().lang).toBe("es");
    await settle();
    arrive();
    await settle();
    // Italian arrived and is ready for next time, but the person has moved on.
    expect(i18n.isCatalogLoaded("it")).toBe(true);
    expect(i18n.useLanguage.getState()).toMatchObject({ choice: "es", lang: "es" });
  });

  it("loadAllCatalogs loads every language and asks once for one already on its way", async () => {
    const { i18n, arrive, fetches } = await fresh();
    const one = i18n.loadCatalog("it");
    const all = i18n.loadAllCatalogs();
    await settle();
    arrive();
    expect(await one).toBe(true);
    await all;
    for (const { code } of i18n.LANGUAGES) expect(i18n.isCatalogLoaded(code), code).toBe(true);
    expect(fetches()).toBe(1);
    expect(i18n.translate("fr", "Undo")).not.toBe("Undo");
  });
});
