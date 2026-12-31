import { errorText } from "@/rpc/errorText";
import { useEffect, useState } from "react";
import { create } from "@bufbuild/protobuf";
import { CompareReadyRequestSchema, type Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { docClient } from "@/rpc/client";
import { useScene } from "@/store/store";
import type { SceneState } from "@/store/types";
import { readyOfScene } from "@/store/devMode";
import { interpolate, type MessageRef } from "@/i18n/core";
import type { Translator } from "@/i18n";
import { makeClearReadyForDevOp, makeDeleteAnnotationOp, makeSetAnnotationOp, makeSetReadyForDevOp, uuid } from "@/tools/ops";

// DEV STATUS: what Develop adds on top of a frame -- "ready for dev", the annotations a designer
// leaves for the developer, and "Compare changes" (the frame now against its state when it was
// marked). The ops are pure (scene -> ops); the comparison is asked of the server
// (CompareReady, internal/devmode), the only place that holds the snapshot.

/**
 * The frame a Dev status applies to: the selected node when it is a frame, otherwise its nearest
 * frame ancestor. null when nothing is selected or the selection is not inside any frame.
 */
export function devFrameOf(scene: SceneState, selection: readonly string[]): string | null {
  for (let cur = selection.length > 0 ? scene.nodes.get(selection[0]) : undefined, guard = 0; cur && guard < 10000; cur = scene.nodes.get(cur.parentId), guard++) {
    if (cur.kind === "frame") return cur.id;
  }
  return null;
}

const now = () => Math.floor(Date.now() / 1000);

/** Marks the frame ready (or marks it again: the server takes a new snapshot, the new baseline). */
export function markReadyOps(nodeId: string, note: string, author: string, at: number = now()): Op[] {
  return [makeSetReadyForDevOp({ nodeId, note: note.trim(), markedBy: author, markedAt: at })];
}

export function unmarkOps(scene: SceneState, nodeId: string): Op[] {
  return readyOfScene(scene)[nodeId] ? [makeClearReadyForDevOp(nodeId)] : [];
}

/** A new annotation on a node; no ops for a blank text. */
export function annotateOps(nodeId: string, category: string, text: string, author: string, at: number = now(), id: string = uuid()): Op[] {
  const t = text.trim();
  if (t === "") return [];
  return [makeSetAnnotationOp({ id, nodeId, category, text: t, author, createdAt: at })];
}

export function deleteAnnotationOps(scene: SceneState, id: string): Op[] {
  return scene.dev?.annotations[id] ? [makeDeleteAnnotationOp(id)] : [];
}

// --- Compare changes ----------------------------------------------------------

export interface ChangeRow {
  nodeId: string;
  nodeName: string;
  kind: "added" | "removed" | "changed";
  /** Empty for an added or removed layer. */
  property: string;
  before: string;
  after: string;
}

export interface ChangeGroup {
  nodeId: string;
  nodeName: string;
  kind: ChangeRow["kind"];
  rows: ChangeRow[];
}

/** One group per layer, in the order the server reported them (geometry first within a layer). */
export function groupChanges(rows: readonly ChangeRow[]): ChangeGroup[] {
  const out: ChangeGroup[] = [];
  const by = new Map<string, ChangeGroup>();
  for (const r of rows) {
    let g = by.get(r.nodeId);
    if (!g) {
      g = { nodeId: r.nodeId, nodeName: r.nodeName, kind: r.kind, rows: [] };
      by.set(r.nodeId, g);
      out.push(g);
    }
    if (r.property !== "") g.rows.push(r);
  }
  return out;
}

/** The names the Design panel gives these properties, whatever part of the node holds them. */
const PROPERTY_NAMES: Record<string, string> = {
  corner_radius: "Corner radius", corner_smoothing: "Smoothing", blend_mode: "Blend mode",
  content: "Content", font_family: "Font", font_size: "Font size", font_weight: "Weight", line_height: "Line",
  letter_spacing: "Tracking", align: "Alignment", italic: "Italic", underline: "Underline",
  strikethrough: "Strikethrough", small_caps: "Small caps", indent: "Indent", inset: "Inset",
  direction: "Direction", spacing: "Spacing", padding_left: "Padding left", padding_top: "Padding top",
  padding_right: "Padding right", padding_bottom: "Padding bottom", main_align: "Main alignment",
  cross_align: "Cross alignment", hug_width: "Hug width", hug_height: "Hug height", wrap: "Wrap",
  column_gap: "Column gap", row_gap: "Row gap",
};

/** Properties where a value left out is a zero, not a choice nobody made. */
const ZERO = /^(x|y|width|height|rotation|opacity)$|(^|[._])(corner_radius|corner_smoothing|letter_spacing|indent|inset|spacing|padding_(left|top|right|bottom)|(column|row)_gap)$/;

/**
 * The two values of a change as the panel shows them. The server leaves out a field at its default, so
 * a layer moved to y = 0, or hidden, came as "unset"; and every plain colour is called "solid".
 */
export function changeValues(t: Translator["t"], r: Pick<ChangeRow, "property" | "before" | "after">): { before: string; after: string } {
  // The words of a layer are shown as they are: they can be "true", or name a colour.
  const words = r.property === "name" || r.property === "text.content";
  const yesNo = !words && (r.before === "true" || r.after === "true");
  const paint = /^(fills|strokes)\[/.test(r.property);
  const show = (v: string): string => {
    if (yesNo) return v === "true" ? t("Yes") : t("No");
    if (v === "") return ZERO.test(r.property) ? "0" : t("unset");
    return paint ? v.replace(/\bsolid (?=#)/, "") : v;
  };
  return { before: show(r.before), after: show(r.after) };
}

/**
 * A property path as a catalog key and its values: "fills[0]" -> "Fill {n}" with n = 1,
 * "corner_radius" -> "Corner radius", "text.font_size" -> "Text font size". The paths come from
 * the server (every field of a node), so only the common ones have a catalog entry; the view
 * shows the others in English, as written here.
 */
export function propertyMessage(p: string): MessageRef {
  const indexed = /^(fills|strokes|effects|layout_grids)\[(\d+)\]$/.exec(p);
  if (indexed) {
    const singular: Record<string, string> = { fills: "Fill {n}", strokes: "Stroke {n}", effects: "Effect {n}", layout_grids: "Layout grid {n}" };
    return { key: singular[indexed[1]], args: { n: Number(indexed[2]) + 1 } };
  }
  const named = PROPERTY_NAMES[p.replace(/^(rect|frame\.auto_layout|frame|text\.style|text)\./, "")];
  if (named) return { key: named };
  const s = p.replace(/\[(\d+)\]/g, " $1").replace(/[._]/g, " ").trim();
  return { key: s.charAt(0).toUpperCase() + s.slice(1) };
}

/** "corner_radius" -> "Corner radius", "fills[0]" -> "Fill 1", "text.font_size" -> "Text font size". */
export function humanProperty(p: string): string {
  const m = propertyMessage(p);
  return interpolate(m.key, m.args);
}

export interface Comparison {
  markedAt: number;
  changes: ChangeRow[];
}

export type CompareFetcher = (docId: string, nodeId: string, signal: AbortSignal) => Promise<Comparison>;

const defaultFetcher: CompareFetcher = async (docId, nodeId, signal) => {
  const r = await docClient.compareReady(create(CompareReadyRequestSchema, { docId, nodeId }), { signal });
  return {
    markedAt: Number(r.markedAt),
    changes: r.changes.map((c) => ({
      nodeId: c.nodeId, nodeName: c.nodeName, kind: c.kind as ChangeRow["kind"], property: c.property, before: c.before, after: c.after,
    })),
  };
};

let fetcher: CompareFetcher = defaultFetcher;
/** Replaces the transport (tests inject a fake server). With no arguments it restores. */
export function setCompareFetcher(f?: CompareFetcher): void {
  fetcher = f ?? defaultFetcher;
}

export const COMPARE_DEBOUNCE_MS = 600;

export interface ComparisonState {
  status: "idle" | "loading" | "error";
  error: string | null;
  result: Comparison | null;
}

/**
 * The comparison of a ready frame, kept up to date while mounted: asked at once, then after every
 * change of the CONFIRMED document's nodes (the server compares what it has), debounced and never
 * with a gesture open. A frame that is not ready (nodeId null) asks for nothing.
 */
export function useReadyComparison(nodeId: string | null, isReady: boolean, markedAt: number): ComparisonState {
  const [state, setState] = useState<ComparisonState>({ status: "idle", error: null, result: null });
  useEffect(() => {
    if (!nodeId || !isReady) {
      setState({ status: "idle", error: null, result: null });
      return;
    }
    let ctl: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const run = () => {
      const scene = useScene.getState().scene;
      if (!scene) return;
      if (useScene.getState().gesture) return schedule(COMPARE_DEBOUNCE_MS);
      ctl?.abort();
      const mine = (ctl = new AbortController());
      setState((s) => ({ ...s, status: "loading", error: null }));
      fetcher(scene.id, nodeId, mine.signal).then(
        (result) => { if (!mine.signal.aborted) setState({ status: "idle", error: null, result }); },
        (err) => { if (!mine.signal.aborted) setState((s) => ({ status: "error", error: errorText(err), result: s.result })); },
      );
    };
    const schedule = (delay: number) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { timer = null; run(); }, delay);
    };
    schedule(0);
    const unsub = useScene.subscribe((st, prev) => {
      if (st.confirmed && (!prev.confirmed || st.confirmed.nodes !== prev.confirmed.nodes)) schedule(COMPARE_DEBOUNCE_MS);
    });
    return () => {
      if (timer) clearTimeout(timer);
      ctl?.abort();
      unsub();
    };
    // markedAt: marking again is a new baseline, so the comparison is asked again.
  }, [nodeId, isReady, markedAt]);
  return state;
}
