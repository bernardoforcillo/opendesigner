import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { loadCatalog, translator, type Translator } from "@/i18n";
import { limitList, limitText } from "@/i18n/limits";

let it_: Translator;
beforeAll(async () => { await loadCatalog("it"); it_ = translator("it"); });

describe("limitText", () => {
  it("keeps the values of a sentence, in the reader's language", () => {
    expect(limitText(it_, "12 slice layers were not imported (that kind is not supported)")).toBe("12 livelli di tipo slice non sono stati importati (tipo non supportato)");
    expect(limitText(it_, "1 instances were imported as plain frames: their component link is not kept")).toMatch(/^1 istanza è stata importata/);
    expect(limitText(it_, "1 image not uploaded: placeholder in its place")).toBe("1 immagine non caricata: al suo posto un segnaposto");
    expect(limitText(it_, "2 embedded fonts were added (subsets: they only have the characters the PDF uses; check the licence)")).toMatch(/^2 font incorporati/);
    expect(limitText(it_, "fonts matched by name only: Inter, Lora (already in the document)")).toBe("font abbinati solo per nome: Inter, Lora (già nel documento)");
    expect(limitText(it_, 'color "a$&b" not recognized (3×)')).toBe('colore "a$&b" non riconosciuto (3×)');
  });

  it("leaves English as it was, and a sentence it does not know", () => {
    const said = ["filter not supported: ignored", "1 embedded font was added (subsets: they only have the characters the PDF uses; check the licence)", "a server's own words"];
    expect(limitList(translator("en"), said)).toBe(said.join("; "));
    expect(limitText(it_, "a server's own words")).toBe("a server's own words");
  });

  // A new warning written in English only is a sentence a reader of another language meets untranslated.
  it("knows every warning of the importers and of the EPS writer", () => {
    const src = (path: string) => readFileSync(path, "utf8");
    const found = (path: string, re: RegExp) => [...src(path).matchAll(re)].map((m) => m[1]!);
    const go = (path: string) => found(path, /(?:c\.warn\(|w = append\(w, (?:fmt\.Sprintf\()?|res\.Warnings, fmt\.Sprintf\()"((?:[^"\\]|\\.)*)"/g)
      .map((s) => s.replaceAll("%d", "3").replaceAll("%q", '"Box"').replace(/%[sv]/g, "slice"));
    const all = [
      ...go("../internal/figimport/fig.go"), ...go("../internal/figimport/variables.go"),
      ...found("src/export/eps.ts", /\bwarn\("([^"]+)"\)/g), ...found("src/export/idml.ts", /notes\.add\("([^"]+)"\)/g),
      ...found("src/svg/importSvg.ts", /\bwarn\(env, "([^"]+)"\)/g), ...found("src/pdf/pdfToSvg.ts", /warnings\.add\("([^"]+)"\)/g), ...found("src/pdf/importPdf.ts", /notes\.add\("([^"]+)"\)/g),
      ...found("src/svg/importSvg.ts", /\bwarn\(env, `([^`]+)`\)/g).map((s) => s.replace(/\$\{[^}]*\}/g, "x")),
    ];
    expect(all.length).toBeGreaterThan(45);
    expect(all.filter((s) => limitText(it_, s) === s)).toEqual([]);
  });
});
