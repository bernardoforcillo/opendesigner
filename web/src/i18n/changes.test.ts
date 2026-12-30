import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { loadCatalog, translator, type Translator } from "@/i18n";
import { changeText, propertyText } from "@/i18n/changes";
import { limitText } from "@/i18n/limits";

const en = translator("en");
let it_: Translator;
beforeAll(async () => { await loadCatalog("it"); it_ = translator("it"); });

describe("the changes of a branch, in words", () => {
  it("says each property once, by the name the panel gives it", () => {
    expect(changeText(en, { kind: "changed", entity: "node", paths: ["x", "y", "layout_sizing_x", "fill_style_id"], conflictPaths: ["x", "y"] })).toEqual({ kind: "changed", thing: "layer", properties: "position, layout, style", conflicts: "position" });
    expect(changeText(it_, { kind: "removed", entity: "component_set", paths: [] })).toEqual({ kind: "rimosso", thing: "gruppo di varianti", properties: "", conflicts: "" });
    expect(changeText(en, { kind: "changed", entity: "node", paths: ["meta"] }).properties).toBe("other settings");
  });

  it("translates why something is not merged", () => {
    expect(limitText(it_, '"Card": its shape changed on the branch and is not merged')).toBe('"Card": la forma è cambiata nel ramo e non viene unita');
    expect(limitText(it_, '"Card": clips_content changed on the branch and is not merged')).toBe('"Card": cambiamento nel ramo non unito (altre impostazioni)');
    expect(limitText(it_, '"Card" is new on the branch but its parent no longer exists in the original')).toMatch(/^"Card" è nuovo nel ramo/);
  });

  it("has a word for every property the server merges, but the layer's notes", () => {
    const go = readFileSync("../internal/merge/merge.go", "utf8");
    const paths = [...go.slice(go.indexOf("var nodePaths"), go.indexOf("// Compute compares")).matchAll(/"(\w+)": true/g)].map((m) => m[1]!);
    expect(paths.length).toBeGreaterThan(25);
    expect(paths.filter((p) => propertyText(en, p) === "other settings").sort()).toEqual(["is_mask", "meta"]);
  });
});
