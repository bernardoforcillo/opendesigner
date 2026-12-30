import { sfntKind, sfntTables } from "@/pdf/sfnt";

// OPENTYPE LAYOUT for the PDF: the glyph substitutions (GSUB) that turn "fi" into one ligature glyph, pick an alternate
// ("salt") or a small-cap form ("smcp"), as the browser does when it draws the text. Supported: lookup types 1 (single),
// 3 (alternate) and 4 (ligature), also through extension lookups (7). NOT supported, and skipped without error: contextual
// and chaining lookups (types 5, 6, 8: `calt`, many Arabic and Indic features), multiple substitution (2), lookup flags
// (mark skipping), mark positioning, and script/language selection (a feature's lookups apply
// whatever the script).

// Of the glyph positions (GPOS), the pair kerning (lookup type 2, also through extension lookups, 9) and, in a font that has
// only that, the older `kern` table (format 0).

export interface Glyph { gid: number; text: string }

type Rule =
  | { kind: "single"; map: Map<number, number> }
  | { kind: "alternate"; map: Map<number, number[]> }
  | { kind: "ligature"; map: Map<number, { components: number[]; lig: number }[]> };

export interface Gsub {
  /** The feature tags the font offers. */
  tags: ReadonlySet<string>;
  /** Applies the enabled features (tag -> value; 0 is off, 1 the first alternate) to a run of glyphs. */
  apply(glyphs: Glyph[], features: ReadonlyMap<string, number>): Glyph[];
}

/** `"liga" 0, "salt" 2, ss01` (CSS font-feature-settings) as tag -> value. */
export function parseFeatures(css: string | undefined): Map<string, number> {
  const out = new Map<string, number>();
  if (!css) return out;
  for (const part of css.split(",")) {
    const m = /^\s*["']?([A-Za-z0-9 ]{4})["']?\s*(on|off|\d+)?\s*$/.exec(part);
    if (!m) continue;
    out.set(m[1]!, m[2] === undefined || m[2] === "on" ? 1 : m[2] === "off" ? 0 : Number(m[2]));
  }
  return out;
}

export function readGsub(data: Uint8Array): Gsub | null {
  if (!sfntKind(data)) return null;
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  try {
    const gsub = sfntTables(v).get("GSUB");
    if (!gsub) return null;
    const base = gsub.offset;
    const u16 = (o: number) => v.getUint16(o);
    const featureList = base + u16(base + 6), lookupList = base + u16(base + 8);

    const featureLookups = new Map<string, number[]>();
    const nFeat = u16(featureList);
    for (let i = 0; i < nFeat; i++) {
      const rec = featureList + 2 + i * 6;
      const tag = String.fromCharCode(v.getUint8(rec), v.getUint8(rec + 1), v.getUint8(rec + 2), v.getUint8(rec + 3));
      const ft = featureList + u16(rec + 4);
      const list = featureLookups.get(tag) ?? [];
      for (let k = 0, n = u16(ft + 2); k < n; k++) list.push(u16(ft + 4 + k * 2));
      featureLookups.set(tag, list);
    }

    const coverage = (o: number): number[] => {
      const out: number[] = [];
      if (u16(o) === 1) {
        for (let i = 0, n = u16(o + 2); i < n; i++) out.push(u16(o + 4 + i * 2));
      } else {
        for (let i = 0, n = u16(o + 2); i < n; i++) {
          const r = o + 4 + i * 6, start = u16(r), end = u16(r + 2), idx = u16(r + 4);
          for (let g = start; g <= end; g++) out[idx + g - start] = g;
        }
      }
      return out;
    };

    const lookups = new Map<number, Rule[]>();
    const lookupRules = (index: number): Rule[] => {
      const cached = lookups.get(index);
      if (cached) return cached;
      const rules: Rule[] = [];
      lookups.set(index, rules);
      const lt = lookupList + u16(lookupList + 2 + index * 2);
      const type = u16(lt);
      for (let s = 0, n = u16(lt + 4); s < n; s++) {
        let st = lt + u16(lt + 6 + s * 2), t = type;
        if (t === 7) { t = u16(st + 2); st += v.getUint32(st + 4); }
        if (t !== 1 && t !== 3 && t !== 4) continue;
        const cov = coverage(st + u16(st + 2));
        if (t === 1) {
          const map = new Map<number, number>();
          if (u16(st) === 1) { const d = v.getInt16(st + 4); cov.forEach((g) => map.set(g, (g + d) & 0xffff)); }
          else cov.forEach((g, i) => map.set(g, u16(st + 6 + i * 2)));
          rules.push({ kind: "single", map });
        } else if (t === 3) {
          const map = new Map<number, number[]>();
          cov.forEach((g, i) => {
            const set = st + u16(st + 6 + i * 2);
            const alts: number[] = [];
            for (let k = 0, c = u16(set); k < c; k++) alts.push(u16(set + 2 + k * 2));
            map.set(g, alts);
          });
          rules.push({ kind: "alternate", map });
        } else {
          const map = new Map<number, { components: number[]; lig: number }[]>();
          cov.forEach((g, i) => {
            const set = st + u16(st + 6 + i * 2);
            const list: { components: number[]; lig: number }[] = [];
            for (let k = 0, c = u16(set); k < c; k++) {
              const lg = set + u16(set + 2 + k * 2);
              const count = u16(lg + 2);
              const components: number[] = [];
              for (let q = 0; q < count - 1; q++) components.push(u16(lg + 4 + q * 2));
              list.push({ components, lig: u16(lg) });
            }
            map.set(g, list);
          });
          rules.push({ kind: "ligature", map });
        }
      }
      return rules;
    };

    return {
      tags: new Set(featureLookups.keys()),
      apply(glyphs, features) {
        const value = new Map<number, number>(); // lookup index -> feature value
        for (const [tag, val] of features) {
          if (val <= 0) continue;
          for (const l of featureLookups.get(tag) ?? []) value.set(l, Math.max(value.get(l) ?? 0, val));
        }
        let run = glyphs;
        for (const l of [...value.keys()].sort((a, b) => a - b)) {
          for (const rule of lookupRules(l)) run = applyRule(run, rule, value.get(l) ?? 1);
        }
        return run;
      },
    };
  } catch {
    return null;
  }
}

function applyRule(run: Glyph[], rule: Rule, val: number): Glyph[] {
  const out: Glyph[] = [];
  for (let i = 0; i < run.length; i++) {
    const g = run[i]!;
    if (rule.kind === "single") {
      const to = rule.map.get(g.gid);
      out.push(to === undefined ? g : { gid: to, text: g.text });
    } else if (rule.kind === "alternate") {
      const pick = rule.map.get(g.gid)?.[val - 1];
      out.push(pick === undefined ? g : { gid: pick, text: g.text });
    } else {
      const hit = rule.map.get(g.gid)?.find((c) => c.components.every((cg, k) => run[i + 1 + k]?.gid === cg));
      if (!hit) { out.push(g); continue; }
      let text = g.text;
      for (let k = 0; k < hit.components.length; k++) text += run[i + 1 + k]!.text;
      out.push({ gid: hit.lig, text });
      i += hit.components.length;
    }
  }
  return out;
}

/** The kerning of a font: how much closer (negative) or farther the second glyph of a pair stands, in font units. */
export type Kerning = (first: number, second: number) => number;

export function readKerning(data: Uint8Array): Kerning | null {
  if (!sfntKind(data)) return null;
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  try {
    const t = sfntTables(v);
    const gpos = t.get("GPOS"), kern = t.get("kern");
    const find = (gpos && pairPositions(v, gpos.offset)) ?? (kern && kernTable(v, kern.offset)) ?? null;
    if (!find) return null;
    const seen = new Map<number, number>();
    return (first, second) => {
      const key = first * 65536 + second;
      let k = seen.get(key);
      if (k === undefined) {
        // A table that points outside the file kerns nothing.
        try { k = find(first, second); } catch { k = 0; }
        seen.set(key, k);
      }
      return k;
    };
  } catch {
    return null;
  }
}

// The `kern` feature's pair lookups, read where they are: a class table can stand for a million pairs.
function pairPositions(v: DataView, base: number): Kerning | null {
  const u16 = (o: number) => v.getUint16(o);
  const featureList = base + u16(base + 6), lookupList = base + u16(base + 8);
  const indices = new Set<number>();
  for (let i = 0, n = u16(featureList); i < n; i++) {
    const rec = featureList + 2 + i * 6;
    if (v.getUint32(rec) !== 0x6b65726e) continue; // "kern"
    const ft = featureList + u16(rec + 4);
    for (let k = 0, c = u16(ft + 2); k < c; k++) indices.add(u16(ft + 4 + k * 2));
  }
  const lookups: number[][] = []; // the subtables of each lookup
  for (const index of [...indices].sort((a, b) => a - b)) {
    const lt = lookupList + u16(lookupList + 2 + index * 2), type = u16(lt);
    const subtables: number[] = [];
    for (let s = 0, n = u16(lt + 4); s < n; s++) {
      let st = lt + u16(lt + 6 + s * 2), kind = type;
      if (kind === 9) { kind = u16(st + 2); st += v.getUint32(st + 4); }
      if (kind === 2) subtables.push(st);
    }
    if (subtables.length > 0) lookups.push(subtables);
  }
  if (lookups.length === 0) return null;

  // The record of `gid` among `n` sorted ones of `size` bytes, each a range of glyphs or one glyph; -1 for none.
  const search = (at: number, n: number, size: number, gid: number, range: boolean): number => {
    let lo = 0, hi = n - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1, o = at + mid * size;
      if (gid < u16(o)) hi = mid - 1;
      else if (gid > u16(range ? o + 2 : o)) lo = mid + 1;
      else return o;
    }
    return -1;
  };
  const covered = (o: number, gid: number): number => {
    const range = u16(o) === 2, r = search(o + 4, u16(o + 2), range ? 6 : 2, gid, range);
    return r < 0 ? -1 : range ? u16(r + 4) + gid - u16(r) : (r - o - 4) / 2;
  };
  const classOf = (o: number, gid: number): number => {
    if (u16(o) === 1) {
      const i = gid - u16(o + 2);
      return i >= 0 && i < u16(o + 4) ? u16(o + 6 + i * 2) : 0;
    }
    const r = search(o + 4, u16(o + 2), 6, gid, true);
    return r < 0 ? 0 : u16(r + 4);
  };
  const bits = (f: number) => { let n = 0; for (; f; f &= f - 1) n++; return n; };
  // The advance comes after the two placements, when they are there.
  const advance = (value: number, format: number) => (format & 4 ? v.getInt16(value + bits(format & 3) * 2) : 0);
  // What a subtable says of the pair; null when it says nothing and the next one is asked.
  const inSubtable = (st: number, first: number, second: number): number | null => {
    const at = covered(st + u16(st + 2), first);
    if (at < 0) return null;
    const f1 = u16(st + 4), f2 = u16(st + 6), size = (bits(f1) + bits(f2)) * 2;
    if (u16(st) === 1) {
      const set = st + u16(st + 10 + at * 2);
      const r = search(set + 2, u16(set), 2 + size, second, false);
      return r < 0 ? null : advance(r + 2, f1);
    }
    const c1 = classOf(st + u16(st + 8), first), c2 = classOf(st + u16(st + 10), second);
    return advance(st + 16 + (c1 * u16(st + 14) + c2) * size, f1);
  };
  return (first, second) => {
    let sum = 0;
    for (const subtables of lookups) {
      for (const st of subtables) {
        const k = inSubtable(st, first, second);
        if (k !== null) { sum += k; break; }
      }
    }
    return sum;
  };
}

function kernTable(v: DataView, base: number): Kerning | null {
  if (v.getUint16(base) !== 0) return null;
  const pairs = new Map<number, number>();
  let st = base + 4;
  for (let i = 0, n = v.getUint16(base + 2); i < n; i++) {
    const coverage = v.getUint16(st + 4);
    // Horizontal kerning values in format 0, not minimums nor across the line.
    if (coverage >> 8 === 0 && (coverage & 7) === 1) {
      for (let k = 0, c = v.getUint16(st + 6); k < c; k++) {
        const o = st + 14 + k * 6, key = v.getUint32(o);
        pairs.set(key, (pairs.get(key) ?? 0) + v.getInt16(o + 4));
      }
    }
    st += v.getUint16(st + 2);
  }
  return pairs.size === 0 ? null : (first, second) => pairs.get(first * 65536 + second) ?? 0;
}
