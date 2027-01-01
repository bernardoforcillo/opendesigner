import type { Bounds } from "@/canvas/geometry";
import { worldBoundsOfNode } from "@/canvas/transform";
import type { SceneState, TransitionLite } from "@/store/types";
import { screenName } from "@/flow/screens";
import { TRIGGER_LABELS } from "@/flow/words";
import { pageOf } from "@/store/instanceOps";
import { currentT, useLanguage } from "@/i18n";
import {
  arrowBetween, arrowFromRectToPoint, bezierBounds, bezierPoint, distanceToBezier, inflate, laneShift, overlaps,
  type Bezier, type Pt,
} from "@/flow/geometry";

// THE ARROW LAYOUT: from the document's transitions to curves in the world.
// It depends only on scene.nodes and scene.transitions, so it is memoized on those
// two references: as long as they do not change (camera moving, hover, selection)
// the renderer and the hit-test reuse the SAME array, without allocating.

export interface Arrow {
  id: string;
  flowId: string;
  /** The page of the screen it leaves, the only one it is drawn on. */
  pageId: string;
  fromId: string;
  toId: string;
  curve: Bezier;
  /** The rectangle that contains the curve (for culling). */
  bounds: Bounds;
  /** The midpoint, where the label pill sits. */
  mid: Pt;
  /** The hotspot (world bounds of the element that triggers), if the transition has one. */
  hotspot: Bounds | null;
  label: string;
  trigger: string;
  guarded: boolean;
}

// How far (world) an arrow to another page sticks out of its screen.
const AWAY = 100;

export interface FlowLayout {
  arrows: Arrow[];
  byId: Map<string, Arrow>;
}

// Half-sides (SCREEN px) of the grab on the label pill: the pill is
// clicked like the arrow. The hit-test divides them by the zoom.
export const LABEL_HIT = { w: 40, h: 11 };

const EMPTY: FlowLayout = { arrows: [], byId: new Map() };

let memo: { nodes: unknown; transitions: unknown; words: string; layout: FlowLayout } | null = null;

function boundsOf(scene: SceneState, id: string): Bounds | null {
  const n = scene.nodes.at(id);
  return n ? worldBoundsOfNode(scene, n) : null;
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}

/** The pill text: the label, otherwise the trigger (the "what" of the transition). */
export function arrowLabel(t: Pick<TransitionLite, "label" | "trigger">): string {
  return t.label.trim() !== "" ? t.label.trim() : currentT().tx(TRIGGER_LABELS[t.trigger] ?? t.trigger);
}

/** Computes the layout of ALL the document's transitions (memoized). */
export function flowLayout(scene: SceneState): FlowLayout {
  // The labels hold words of the interface: another language is another layout.
  const { lang, revision } = useLanguage.getState();
  const words = `${lang}/${revision}`;
  if (memo && memo.words === words && memo.nodes === scene.nodes && memo.transitions === scene.transitions) return memo.layout;
  const all = Object.values(scene.transitions);
  if (all.length === 0) {
    memo = { nodes: scene.nodes, transitions: scene.transitions, words, layout: EMPTY };
    return EMPTY;
  }
  // Stable order (by id): an arrow's lane must not change when
  // another one arrives from a peer.
  all.sort((a, b) => (a.id < b.id ? -1 : 1));
  // How many arrows share each pair of screens (in either direction).
  const counts = new Map<string, number>();
  for (const t of all) {
    const k = pairKey(t.fromId, t.toId);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  const arrows: Arrow[] = [];
  const byId = new Map<string, Arrow>();
  for (const t of all) {
    const fromScreen = boundsOf(scene, t.fromId);
    const toScreen = boundsOf(scene, t.toId);
    if (!fromScreen || !toScreen) continue;
    const k = pairKey(t.fromId, t.toId);
    const lane = seen.get(k) ?? 0;
    seen.set(k, lane + 1);
    const hotspot = t.elementId !== "" ? boundsOf(scene, t.elementId) : null;
    // With a hotspot the arrow is born from the element (the button), not from the edge
    // of the screen: that is where the user would read it.
    const start = hotspot ?? fromScreen;
    const count = counts.get(k) ?? 1;
    const pageId = pageOf(scene, t.fromId);
    // To a screen of another page: its place there means nothing here, so the arrow just steps out and names it.
    const away = pageOf(scene, t.toId) !== pageId;
    const curve = away
      ? arrowFromRectToPoint(start, { x: fromScreen.x + fromScreen.width + AWAY, y: start.y + start.height / 2 })
      : arrowBetween(start, toScreen, laneShift(lane, count), t.fromId === t.toId);
    const arrow: Arrow = {
      id: t.id,
      flowId: t.flowId,
      pageId,
      fromId: t.fromId,
      toId: t.toId,
      curve,
      bounds: bezierBounds(curve),
      // The pill sits at mid-curve; with several arrows on the same pair it
      // is staggered along the curve, so the labels do not cover each other.
      mid: away ? curve.p3 : bezierPoint(curve, count <= 1 ? 0.5 : Math.min(0.72, Math.max(0.28, 0.5 + (lane - (count - 1) / 2) * 0.16))),
      hotspot,
      // Only where it goes: with the label before it the name was what got cut, and the list has both.
      label: away ? `→ ${screenName(scene, t.toId)}` : arrowLabel(t),
      trigger: t.trigger,
      guarded: t.guard.trim() !== "",
    };
    arrows.push(arrow);
    byId.set(arrow.id, arrow);
  }
  const layout = { arrows, byId };
  memo = { nodes: scene.nodes, transitions: scene.transitions, words, layout };
  return layout;
}

let pageMemo: { of: FlowLayout; pageId: string; layout: FlowLayout } | null = null;

/** The arrows of one page (null: the first): each page has its own space, and those of another floated over this one. */
export function flowLayoutOn(scene: SceneState, currentPageId: string | null | undefined): FlowLayout {
  const of = flowLayout(scene);
  const pageId = currentPageId ?? scene.pages[0]?.id ?? "";
  if (pageMemo && pageMemo.of === of && pageMemo.pageId === pageId) return pageMemo.layout;
  const arrows = of.arrows.filter((a) => a.pageId === pageId);
  const layout = arrows.length === of.arrows.length ? of : { arrows, byId: new Map(arrows.map((a) => [a.id, a])) };
  pageMemo = { of, pageId, layout };
  return layout;
}

// Where else on its curve a pill may sit, nearest the middle first; the ends are left to the dot and the head.
const SLIDES = [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74, 0.18, 0.82] as const;

/**
 * Where each label pill of one flow is DRAWN (world): the arrow's midpoint, or elsewhere on the same
 * arrow when another pill already stands there.
 *
 * The midpoints are staggered along the curves, but in world units: zoomed out to see a whole flow, two
 * arrows between the same screens ("Get started" one way, "Back" the other) put their pills on top of
 * each other and only one could be read -- on the Onboarding template as it opens. A pill has a fixed size
 * on SCREEN, so whether two collide depends on the zoom. One that would cover another first slides along its
 * own curve, where it is still read as that arrow's; with no free spot there it steps down by its own height
 * until it is free. Drawing and picking both read this, so a pill is grabbed where it shows.
 */
export function labelCentres(layout: FlowLayout, zoom: number, flowId: string | null | undefined): Map<string, { x: number; y: number }> {
  const out = new Map<string, { x: number; y: number }>();
  const z = zoom > 0 ? zoom : 1;
  const mine = layout.arrows.filter((a) => a.flowId === flowId && a.label !== "");
  if (mine.length > 400) return out; // a huge flow: the plain midpoints, not a quadratic pass per frame
  const placed: { x: number; y: number; w: number }[] = [];
  const halfH = (LABEL_PILL_H / 2 + 1) / z;
  for (const a of mine) {
    // Half the pill's width, from its text: close enough to tell a collision without a canvas to measure on.
    const w = (Math.min(140, a.label.length * 6.2) / 2 + 9) / z;
    const covers = (x: number, y: number) => placed.find((p) => Math.abs(p.x - x) < p.w + w && Math.abs(p.y - y) < halfH * 2);
    let { x, y } = a.mid;
    if (covers(x, y)) {
      // The label of an arrow to another page sits at its tip, not along it.
      const free = a.mid === a.curve.p3 ? undefined : SLIDES.map((t) => bezierPoint(a.curve, t)).find((p) => !covers(p.x, p.y));
      if (free) ({ x, y } = free);
      else for (let tries = 0; tries < 8; tries++) {
        const hit = covers(x, y);
        if (!hit) break;
        y = hit.y + halfH * 2;
      }
    }
    placed.push({ x, y, w });
    out.set(a.id, { x, y });
  }
  return out;
}

/** The height of a label pill on screen, px (the renderer draws it this tall). */
export const LABEL_PILL_H = 18;

/** The arrows that touch the view (world): culling for large documents. */
export function arrowsInView(layout: FlowLayout, view: Bounds, pad: number): Arrow[] {
  const v = inflate(view, pad);
  return layout.arrows.filter((a) => overlaps(a.bounds, v));
}

/**
 * The arrow under (x, y) (world), the closest within `tol` world units, with
 * priority to the arrows of flow `preferFlowId`. null if none. Label
 * pill included: `labelHalf` is the half-side (world) of its grab box
 * around the midpoint.
 */
export function hitArrow(
  layout: FlowLayout,
  x: number,
  y: number,
  tol: number,
  labelHalf: { w: number; h: number },
  allowed?: (a: Arrow) => boolean,
  centres?: Map<string, { x: number; y: number }>,
): Arrow | null {
  let best: Arrow | null = null;
  let bestD = Infinity;
  for (const a of layout.arrows) {
    if (allowed && !allowed(a)) continue;
    // The prefilter also lets the pill through, which sticks out of the rectangle of the
    // control points (a straight arrow has zero height).
    const px = Math.max(tol, labelHalf.w);
    const py = Math.max(tol, labelHalf.h);
    if (x < a.bounds.x - px || x > a.bounds.x + a.bounds.width + px) continue;
    // A pill moved off its curve is still part of what can be grabbed.
    const moved = centres?.get(a.id);
    const onPill = moved !== undefined && Math.abs(x - moved.x) <= labelHalf.w && Math.abs(y - moved.y) <= labelHalf.h;
    if (!onPill && (y < a.bounds.y - py || y > a.bounds.y + a.bounds.height + py)) continue;
    let d = distanceToBezier(a.curve, x, y);
    // Inside the label pill it counts as a full hit.
    const mid = centres?.get(a.id) ?? a.mid;
    if (Math.abs(x - mid.x) <= labelHalf.w && Math.abs(y - mid.y) <= labelHalf.h) d = 0;
    if (d <= tol && d < bestD) {
      best = a;
      bestD = d;
    }
  }
  return best;
}
