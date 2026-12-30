import type { TextRunLite, TextStyleDefLite, TextStyleLite } from "@/store/types";
import { applyRun, flattenStyle } from "@/store/richText";

// BOLD, ITALIC AND UNDERLINE ON SOME CHARACTERS (Ctrl+B / I / U while editing a text).
//
// The look of a range is a CHARACTER STYLE (docs/rich-text.md), so these keys apply one that says only that. The
// first one in the document that says exactly it is used, and one is made when there is none: a document gets a
// single "Bold", not one per word. Over a range that already has a style of its own (a colour, say), the new one is
// based on it, so nothing of it is lost and taking the bold off gives it back.

export type CharFormat = "bold" | "italic" | "underline";

const isBold = (weight: string) => weight === "bold" || Number(weight) >= 600;

interface Look { root: string; weight: string; italic: boolean; underline: boolean }
type Defs = Readonly<Record<string, TextStyleDefLite>>;

/** A style that says nothing but weight, italic and underline comes apart into those and its base; any other is a base. */
function lookOf(defs: Defs, id: string): Look {
  const plain: Look = { root: id, weight: "", italic: false, underline: false };
  const d = defs[id];
  if (!d) return { ...plain, root: "" };
  const { fontWeight, italic, underline, fontFamily, fontSize, lineHeight, align, ...rest } = d.style;
  const more = fontFamily !== "" || fontSize !== 0 || lineHeight !== 0 || align !== "left" || Object.values(rest).some((v) => v !== undefined);
  if (d.kind !== "character" || more || (!fontWeight && !italic && !underline)) return plain;
  return { root: d.basedOn ?? "", weight: fontWeight, italic: italic === true, underline: underline === true };
}

const sameLook = (a: Look, b: Look) => a.root === b.root && a.weight === b.weight && a.italic === b.italic && a.underline === b.underline;

/**
 * Turns `format` on over `start..end`, or off when all of it already has it. Returns the new runs and the styles that
 * had to be made for them; null when there is nothing it can do (an italic that comes from the text itself cannot be
 * taken off a part of it: a character style only adds).
 */
export function toggleCharFormat(
  defs: Defs,
  base: TextStyleLite,
  runs: readonly TextRunLite[],
  start: number,
  end: number,
  format: CharFormat,
  makeDef: (look: { bold?: boolean; italic: boolean; underline: boolean; basedOn?: string }) => { id: string; name: string },
): { runs: TextRunLite[]; made: TextStyleDefLite[] } | null {
  if (end <= start) return null;
  // The stretches of one style each, the ones without a style included.
  const cuts = [...new Set([start, end, ...runs.flatMap((r) => [r.start, r.end]).filter((p) => p > start && p < end)])].sort((a, b) => a - b);
  const parts = cuts.slice(0, -1).map((from, i) => {
    const look = lookOf(defs, runs.find((r) => r.start <= from && from < r.end)?.styleId ?? "");
    const under = look.root ? flattenStyle(defs, look.root)?.style : undefined;
    const below = { weight: under?.fontWeight || base.fontWeight, italic: !!(under?.italic || base.italic), underline: !!(under?.underline || base.underline) };
    return { from, to: cuts[i + 1], look, below };
  });
  const has = (p: (typeof parts)[number]) => (format === "bold" ? isBold(p.look.weight || p.below.weight) : p.look[format] || p.below[format]);
  const on = !parts.every(has);
  const known: Record<string, TextStyleDefLite> = { ...defs };
  const made: TextStyleDefLite[] = [];
  let out = runs.map((r) => ({ ...r }));
  for (const p of parts) {
    const next = { ...p.look };
    if (format === "bold") next.weight = on === isBold(p.below.weight) ? "" : on ? "700" : "400";
    else next[format] = on && !p.below[format];
    if (sameLook(next, p.look)) continue;
    let id = next.root;
    if (next.weight || next.italic || next.underline) {
      const found = Object.values(known).find((d) => d.kind === "character" && sameLook(lookOf(known, d.id), next));
      if (found) id = found.id;
      else {
        const named = makeDef({ ...(next.weight ? { bold: next.weight === "700" } : {}), italic: next.italic, underline: next.underline, ...(next.root ? { basedOn: known[next.root].name } : {}) });
        const def: TextStyleDefLite = {
          ...named, kind: "character",
          style: { fontFamily: "", fontSize: 0, fontWeight: next.weight, lineHeight: 0, align: "left", ...(next.italic ? { italic: true } : {}), ...(next.underline ? { underline: true } : {}) },
          ...(next.root ? { basedOn: next.root } : {}),
        };
        known[def.id] = def;
        made.push(def);
        id = def.id;
      }
    }
    out = applyRun(out, p.from, p.to, id);
  }
  return JSON.stringify(out) === JSON.stringify(runs) ? null : { runs: out, made };
}
