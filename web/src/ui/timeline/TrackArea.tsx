import { parseFxLayerProp, parseFxStringProp } from "@/animation/fx/props";
import { useEffectText } from "@/ui/timeline/EffectTextDialog";
import { useEffect, useRef, useState } from "react";
import { Button as RacButton } from "react-aria-components";
import { EmptyState, Icon } from "@/ui/ds";
import { AnimIconButton, AnyAnimIcon, nodeKindIcon } from "@/ui/ds/anim-parts";
import { useScene } from "@/store/store";
import { canWrite, useAccess } from "@/rpc/access";
import type { ClipLite } from "@/store/types";
import { commitClip, useTimeline } from "@/animation/timelineStore";
import {
  propLabel, SNAP_MS, addKeyframe, dragDelta, formatTime, moveKeyframes, removeTrack,
  rulerTicks, sameKey, snapTime, valueAt, type KeyRef,
} from "@/animation/timelineLogic";
import { useT } from "@/i18n";

// THE TRACK AREA: the ruler, one row per track with its keyframes and the
// playhead. Everything that is dragged works on a DRAFT in the view store
// (`draftClip`: the canvas samples it live) and writes ONE `SetClip` on release.

export const LABEL_W = 208;
const PAD = 16;
/** Right margin: the label of the last tick (centered on the tick) must not leave the lane. */
const END_PAD = 28;
const ROW_H = 30;
const RULER_H = 26;
/** Drag threshold (px) below which a press on a keyframe is a click. */
const DRAG_SLOP_PX = 3;
/** Radius (px) of snapping to nearby keyframes. */
const SNAP_PX = 6;

interface KfDrag {
  pointerId: number;
  startX: number;
  base: ClipLite;
  sel: KeyRef[];
  primary: KeyRef;
  moved: boolean;
  /** The press was inside a multiple selection: without dragging, it reduces it to the keyframe alone. */
  collapse: boolean;
  result: { clip: ClipLite; sel: KeyRef[] } | null;
}

export function TrackArea({ clip }: { clip: ClipLite }) {
  // Under another name: `t` is a ruler tick and `tr` a track below. A built-in property name is a catalog key;
  // an effect's label is built from the EffectCraft catalog and shows as written.
  const i18n = useT();
  const writable = canWrite(useAccess((s) => s.role));
  const scene = useScene((s) => s.scene);
  const layerName = (id: string) => scene?.nodes.get(id)?.name;
  const nodeSelection = useScene((s) => s.selection);
  const playhead = useTimeline((s) => s.playhead);
  const zoom = useTimeline((s) => s.zoom);
  const selection = useTimeline((s) => s.selection);
  const scroller = useRef<HTMLDivElement>(null);
  const [viewW, setViewW] = useState(0);
  const kfDrag = useRef<KfDrag | null>(null);
  const scrubbing = useRef<number | null>(null);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const read = () => setViewW(el.clientWidth);
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const laneViewW = Math.max(240, (viewW || 720) - LABEL_W);
  const ppm = ((laneViewW - PAD - END_PAD) / clip.duration) * zoom;
  const innerW = PAD + END_PAD + clip.duration * ppm;
  const xOf = (t: number) => PAD + t * ppm;
  const tAt = (clientX: number, laneLeft: number) => (clientX - laneLeft - PAD) / ppm;

  // Ctrl + wheel: horizontal zoom of the timeline. Non-passive native listener:
  // React's cannot cancel the page zoom.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const st = useTimeline.getState();
      st.setZoom(st.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const tl = () => useTimeline.getState();

  // --- scrolling (ruler and empty space of the rows) -----------------------------
  const scrubTo = (e: React.PointerEvent, laneLeft: number) => {
    const t = snapTime(tAt(e.clientX, laneLeft), clip.duration, [], { free: e.shiftKey });
    tl().setPlayhead(t);
  };
  const scrubDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    scrubbing.current = e.pointerId;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* no capture (jsdom) */ }
    scrubTo(e, e.currentTarget.getBoundingClientRect().left);
  };
  const scrubMove = (e: React.PointerEvent<HTMLElement>) => {
    if (scrubbing.current !== e.pointerId) return;
    scrubTo(e, e.currentTarget.getBoundingClientRect().left);
  };
  const scrubUp = (e: React.PointerEvent<HTMLElement>) => {
    if (scrubbing.current !== e.pointerId) return;
    scrubbing.current = null;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* already released */ }
  };

  // --- keyframe ---------------------------------------------------------------------
  const kfDown = (e: React.PointerEvent<HTMLElement>, ref: KeyRef) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const st = tl();
    const inSel = st.selection.some((r) => sameKey(r, ref));
    const mod = e.ctrlKey || e.metaKey;
    const sel = mod
      ? inSel ? st.selection.filter((r) => !sameKey(r, ref)) : [...st.selection, ref]
      : inSel ? st.selection : [ref];
    st.select(sel);
    if (mod && inSel) return; // removed from the selection: no drag
    kfDrag.current = { pointerId: e.pointerId, startX: e.clientX, base: clip, sel, primary: ref, moved: false, collapse: !mod && inSel && sel.length > 1, result: null };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* no capture (jsdom) */ }
  };
  const kfMove = (e: React.PointerEvent<HTMLElement>) => {
    const d = kfDrag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    if (!writable) return; // a viewer selects a keyframe and reads it; dragging would only be refused
    const dx = e.clientX - d.startX;
    if (!d.moved && Math.abs(dx) < DRAG_SLOP_PX) return;
    d.moved = true;
    // Snapping: 10 ms grid, other keyframes and playhead within SNAP_PX; Shift = free.
    const delta = dragDelta(d.base, d.sel, d.primary, dx / ppm, { free: e.shiftKey, thresholdMs: SNAP_PX / ppm, extra: [tl().playhead] });
    d.result = moveKeyframes(d.base, d.sel, delta);
    tl().setDraftClip(d.result.clip);
  };
  const kfUp = (e: React.PointerEvent<HTMLElement>) => {
    const d = kfDrag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    kfDrag.current = null;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    const st = tl();
    if (d.moved && d.result) {
      // ONE op for the whole drag.
      commitClip(d.result.clip);
      st.select(d.result.sel);
      st.setDraftClip(null);
      return;
    }
    if (d.collapse) st.select([d.primary]);
    const k = d.base.tracks[d.primary.track]?.keyframes[d.primary.key];
    if (k) st.setPlayhead(k.time);
  };
  const kfCancel = () => {
    kfDrag.current = null;
    tl().setDraftClip(null);
  };

  const addAt = (ti: number, t: number) => {
    if (!writable) return;
    const v = valueAt(clip, ti, t);
    if (v === undefined) return;
    const r = addKeyframe(clip, ti, t, v);
    commitClip(r.clip);
    tl().select([r.ref]);
  };

  const ticks = rulerTicks(ppm, 0, clip.duration);

  return (
    <div
      ref={scroller}
      className="relative min-h-0 min-w-0 flex-1 overflow-auto outline-none"
      onPointerDown={(e) => {
        // Clicking on empty space clears the keyframe selection.
        if (e.target === e.currentTarget) tl().select([]);
      }}
    >
      <div className="relative" style={{ width: LABEL_W + innerW, minHeight: "100%" }}>
        {/* THE RULER: ticks auto-scaled with zoom; dragging it scrubs the playhead. */}
        <div className="sticky top-0 z-20 flex border-b border-line bg-surface" style={{ height: RULER_H }}>
          <div className="sticky left-0 z-30 flex shrink-0 items-center border-r border-line bg-surface px-3 text-[11px] text-fg-subtle" style={{ width: LABEL_W }}>
            <span className="tabular-nums">{formatTime(clip.duration)}</span>
            <span className="ml-auto flex items-center gap-0.5">
              <AnimIconButton icon="zoomOut" label={i18n.t("Zoom out")} size={22} onPress={() => tl().setZoom(zoom / 1.5)} />
              <AnimIconButton icon="fit" label={i18n.t("Fit to clip")} size={22} onPress={() => tl().setZoom(1)} />
              <AnimIconButton icon="zoomIn" label={i18n.t("Zoom in")} size={22} onPress={() => tl().setZoom(zoom * 1.5)} />
            </span>
          </div>
          <div
            role="slider"
            aria-label={i18n.t("Playhead")}
            aria-valuemin={0}
            aria-valuemax={clip.duration}
            aria-valuenow={Math.round(playhead)}
            aria-valuetext={formatTime(playhead)}
            tabIndex={0}
            className="relative cursor-col-resize touch-none select-none outline-none focus-visible:shadow-[var(--ring)]"
            style={{ width: innerW }}
            onPointerDown={scrubDown}
            onPointerMove={scrubMove}
            onPointerUp={scrubUp}
            onPointerCancel={scrubUp}
            onKeyDown={(e) => {
              const step = e.shiftKey ? 100 : SNAP_MS;
              if (e.key === "ArrowRight") { e.preventDefault(); tl().setPlayhead(snapTime(playhead + step, clip.duration, [], { free: true })); }
              else if (e.key === "ArrowLeft") { e.preventDefault(); tl().setPlayhead(snapTime(playhead - step, clip.duration, [], { free: true })); }
            }}
          >
            {ticks.map((t) => (
              <span key={t.t} className="pointer-events-none absolute bottom-0" style={{ left: xOf(t.t) }}>
                <span className={`absolute bottom-0 w-px ${t.major ? "h-2.5 bg-fg-subtle forced-colors:bg-[CanvasText]" : "h-1.5 bg-line-strong forced-colors:bg-[CanvasText]"}`} />
                {t.major && (
                  <span className="absolute bottom-2.5 -translate-x-1/2 whitespace-nowrap text-[10px] tabular-nums text-fg-subtle">
                    {formatTime(t.t)}
                  </span>
                )}
              </span>
            ))}
            <span aria-hidden="true" className="pointer-events-none absolute -bottom-1 -translate-x-1/2 text-accent" style={{ left: xOf(playhead) }}>
              <Icon name="chevronDown" size={12} strokeWidth={2.5} />
            </span>
          </div>
        </div>

        {/* THE TRACKS */}
        {clip.tracks.length === 0 ? (
          <div className="sticky left-0" style={{ width: viewW || undefined }}>
            <EmptyState
              icon="sparkle"
              title={writable ? i18n.t("Animate something: select a layer and press + Property") : i18n.t("Nothing moves in this clip yet.")}
              hint={writable ? i18n.t("Or start from a preset: Fade in, Slide up, Pop, Spin, Pulse, Draw.") : undefined}
            />
          </div>
        ) : (
          clip.tracks.map((tr, ti) => {
            const node = scene?.nodes.get(tr.nodeId);
            const nodeSelected = nodeSelection.includes(tr.nodeId);
            const kf = tr.keyframes;
            const prop = propLabel(tr.prop, layerName, i18n.tx);
            return (
              <div key={`${tr.nodeId}|${tr.prop}`} className="flex border-b border-line/70" style={{ height: ROW_H }}>
                <div
                  className={`sticky left-0 z-10 flex shrink-0 items-center gap-1.5 border-r border-line bg-surface pl-3 pr-1 ${nodeSelected ? "bg-accent-soft" : ""}`}
                  style={{ width: LABEL_W }}
                >
                  <RacButton
                    aria-label={i18n.t("Select {name}", { name: node?.name ?? tr.nodeId })}
                    onPress={() => node && useScene.getState().setSelection([tr.nodeId])}
                    className="flex min-w-0 flex-1 items-center gap-1.5 rounded text-left text-[12px] outline-none data-[focus-visible]:shadow-[var(--ring)]"
                  >
                    <span className="shrink-0 text-fg-subtle"><AnyAnimIcon name={nodeKindIcon(node)} size={13} /></span>
                    <span className={`truncate font-medium ${nodeSelected ? "text-accent" : "text-fg"}`}>
                      {node ? (node.name.trim() !== "" ? node.name : node.kind) : i18n.t("(deleted)")}
                    </span>
                    <span title={prop} className="max-w-[65%] shrink-0 truncate text-fg-subtle">{prop}</span>
                  </RacButton>
                  {!writable ? null : <>
                  {parseFxStringProp(tr.prop) ? (
                    <AnimIconButton icon="sliders" label={i18n.t("Edit the text")} size={22} onPress={() => { const sp = parseFxStringProp(tr.prop); if (sp) useEffectText.getState().open({ effectId: sp.effect, mode: "edit", nodeId: tr.nodeId }); }} />
                  ) : parseFxLayerProp(tr.prop) ? null : (
                  <AnimIconButton
                    icon="diamondPlus"
                    label={i18n.t("Add a keyframe at the playhead on {prop}", { prop })}
                    size={22}
                    onPress={() => addAt(ti, Math.round(playhead))}
                  />
                  )}
                  <AnimIconButton
                    icon="x"
                    label={i18n.t("Remove the {prop} track", { prop })}
                    size={22}
                    onPress={() => {
                      commitClip(removeTrack(clip, ti));
                      tl().select([]);
                    }}
                  />
                  </>}
                </div>
                <div
                  role="group"
                  aria-label={i18n.t("{prop} track of {name}", { prop, name: node?.name ?? tr.nodeId })}
                  className="relative shrink-0 cursor-col-resize touch-none"
                  style={{ width: innerW }}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    if (!e.shiftKey) tl().select([]);
                    scrubDown(e);
                  }}
                  onPointerMove={scrubMove}
                  onPointerUp={scrubUp}
                  onPointerCancel={scrubUp}
                  onDoubleClick={(e) => addAt(ti, snapTime(tAt(e.clientX, e.currentTarget.getBoundingClientRect().left), clip.duration, kf.map((k) => k.time), { free: e.shiftKey }))}
                >
                  {/* the segments between one keyframe and the next */}
                  {kf.slice(0, -1).map((k, i) => (
                    <span
                      key={`seg${i}`}
                      aria-hidden="true"
                      className="pointer-events-none absolute top-1/2 h-1 -translate-y-1/2 rounded-full bg-accent/25 forced-colors:bg-[GrayText]"
                      style={{ left: xOf(k.time), width: Math.max(0, (kf[i + 1].time - k.time) * ppm) }}
                    />
                  ))}
                  {kf.map((k, ki) => {
                    const ref: KeyRef = { track: ti, key: ki };
                    const sel = selection.some((r) => sameKey(r, ref));
                    return (
                      <button
                        key={ki}
                        type="button"
                        // What the panel's arrow keys look for: the accessible name changes with the language.
                        data-keyframe=""
                        aria-label={i18n.t("Keyframe at {time}, value {value}", { time: formatTime(k.time), value: Math.round(k.value * 1000) / 1000 })}
                        aria-pressed={sel}
                        className="group absolute top-1/2 flex h-4 w-4 -translate-x-1/2 -translate-y-1/2 cursor-grab items-center justify-center outline-none active:cursor-grabbing"
                        style={{ left: xOf(k.time) }}
                        onPointerDown={(e) => kfDown(e, ref)}
                        onPointerMove={kfMove}
                        onPointerUp={kfUp}
                        onPointerCancel={kfCancel}
                        onDoubleClick={(e) => e.stopPropagation()}
                      >
                        <span
                          className={
                            "block h-2.5 w-2.5 rotate-45 rounded-[2px] border-2 transition-colors group-focus-visible:shadow-[var(--ring)] " +
                            (sel
                              ? "border-accent bg-accent"
                              : "border-fg-muted bg-raised group-hover:border-accent")
                          }
                        />
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })
        )}

        {/* THE PLAYHEAD: its head is in the ruler, which covered it from here; its line crosses the rows, and no help text. */}
        {clip.tracks.length > 0 && (
          <span data-playhead aria-hidden="true" className="pointer-events-none absolute bottom-0 top-0 z-10 w-px -translate-x-1/2 bg-accent forced-colors:bg-[Highlight]" style={{ left: LABEL_W + xOf(playhead) }} />
        )}
      </div>
    </div>
  );
}
