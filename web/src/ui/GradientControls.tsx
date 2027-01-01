import type { ReactNode } from "react";
import { shownError } from "@/i18n/errors";
import { useT, type MessageKey } from "@/i18n";
import { useRef, useState } from "react";
import { useScene } from "@/store/store";
import { uploadAsset } from "@/rpc/assets";
import type { FillLite } from "@/store/types";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { Icon } from "@/ui/ds";
import { CHECKER } from "@/ui/ds/props-controls";
import { PaintKindMenu } from "@features/editor/components/molecules/PaintKindMenu";
import { ColorField } from "@/ui/fields/ColorField";
import { NumberField } from "@/ui/fields/NumberField";
import {
  addGradientStopOps, imagePaintOps, fillKindOf, type PaintTarget, fillKindOps, gradientAngleOf, gradientAngleOps, gradientStopOps,
  gradientStopPositionOps, removeGradientStopOps, type FillKind, type NodeLookup, meshPointOps, meshSizeOps,
} from "@/ui/gradientOps";

// Each kind as a small square painted that way: seven words took three lines, twice over in a shape with a stroke.
const INK = "currentColor", CLEAR = "transparent";
const quarter = (to: string, at: string) => `linear-gradient(to ${to}, ${INK}, ${CLEAR} 50%) ${at} / 50% 50% no-repeat`;
const sample = (background: string) => <span aria-hidden="true" className="size-3.5 rounded-[3px] shadow-[inset_0_0_0_1px_currentColor]" style={{ background }} />;

// The labels are catalog keys (the English text); PaintKindMenu translates them at render.
export const KINDS: { value: FillKind; label: MessageKey; art: ReactNode }[] = [
  { value: "solid", label: "Solid", art: sample(INK) },
  { value: "linear", label: "Linear", art: sample(`linear-gradient(90deg, ${INK}, ${CLEAR})`) },
  { value: "radial", label: "Radial", art: sample(`radial-gradient(circle, ${INK}, ${CLEAR} 70%)`) },
  { value: "angular", label: "Angular", art: sample(`conic-gradient(${INK}, ${CLEAR})`) },
  { value: "diamond", label: "Diamond", art: sample([quarter("top left", "0 0"), quarter("top right", "100% 0"), quarter("bottom left", "0 100%"), quarter("bottom right", "100% 100%")].join(", ")) },
  { value: "image", label: "Image", art: <Icon name="image" size={14} /> },
  { value: "mesh", label: "Mesh", art: sample(["90deg", "0deg"].map((a) => `linear-gradient(${a}, ${CLEAR} 45%, ${INK} 45% 55%, ${CLEAR} 55%)`).join(", ")) },
];

const inScene: NodeLookup = (id) => useScene.getState().scene?.nodes.at(id);

// The first selected node's box, for the angle of an angular gradient (measured in world units).
function selectedBox(): { width: number; height: number } | undefined {
  const st = useScene.getState();
  const n = st.selection[0] ? st.scene?.nodes.at(st.selection[0]) : undefined;
  return n ? { width: n.width, height: n.height } : undefined;
}

// A model color (float 0..1, alpha included) as a CSS value. Here and not
// in ColorField because it serves ONLY to draw the strip: the hexadecimal field
// stays the only "UI edge" for the values the user reads and writes.
function css(c: { r: number; g: number; b: number; a: number }): string {
  const ch = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);
  return `rgb(${ch(c.r)} ${ch(c.g)} ${ch(c.b)} / ${c.a})`;
}

/**
 * The fill type (solid / linear / radial / angular / diamond) and, for a gradient,
 * the preview, the two colors at the ends and the angle. It does not know gestures: it emits
 * ops through `run`, the same `runGesture` as the panel, so a type change
 * is ONE undo step like any other change.
 *
 * The STRIP is a real preview: the model's same stops, in order of
 * position, above the checkerboard (transparency can be read too). The handles
 * below the strip are the stops' points, colored like the stop -- they are
 * decorative: colors are changed from the fields below, which also carry the
 * accessible name.
 */
export function GradientControls({
  fill, run, solid, target = "fill", lookup = inScene, inStyle = false,
}: {
  fill: FillLite | null;
  /** Which paint it edits: the first fill (default) or the first stroke's. */
  target?: PaintTarget;
  run: (build: (ids: readonly string[]) => Op[]) => void;
  /** The SOLID fill's color field: it sits under the segments, and exists only without a gradient. */
  solid?: ReactNode;
  /** Where the ops read the paint they change: the document's nodes, or the paint of a shared style. */
  lookup?: NodeLookup;
  /** Editing a shared style's paint: its colours and its geometry, not what kind of paint it is. */
  inStyle?: boolean;
}) {
  const { t } = useT();
  const kind = fillKindOf(fill);
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  // The file goes up as a content-addressed asset (like an image node's); the paint stores its hash.
  const upload = async (file: File | undefined) => {
    const scene = useScene.getState().scene;
    if (!file || !scene) return;
    try {
      const ref = await uploadAsset(scene.id, file);
      setUploadError(null);
      run((ids) => imagePaintOps(ids, lookup, { assetHash: ref.hash }, target));
    } catch (e) {
      setUploadError(shownError(e, t("could not upload the image")));
    }
  };
  const g = fill?.gradient;
  const last = g ? g.stops.length - 1 : 0;
  const ordered = g ? [...g.stops].sort((a, b) => a.position - b.position) : [];
  const plain = !g && !fill?.image && !fill?.mesh ? solid : undefined;
  return (
    <div className="flex flex-col gap-2">
      {(plain || (!inStyle && fill)) && <div className="flex gap-1.5">
      {/* The colour first: the square of the kind before it looked like a second colour. */}
      {plain && <div className="flex min-w-0 flex-1 flex-col gap-2">{plain}</div>}
      {/* What kind of paint it is, once there is one: seven kinds of nothing were on every text and picture without a fill. */}
      {!inStyle && fill && <PaintKindMenu
        label={target === "fill" ? "Fill type" : "Stroke type"}
        value={kind}
        options={KINDS}
        compact={!!plain}
        onPick={(k) => { if (k === "image") { if (!fill.image) fileInput.current?.click(); } else if (k !== kind) run((ids) => fillKindOps(ids, lookup, k, target)); }}
      />}
      </div>}
      <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/gif,image/webp" aria-label={t("Image file")} className="hidden"
        onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} />
      {fill?.image && (
        <div className="flex items-center gap-2">
          <select
            aria-label={t("Image scale")} className="h-7 min-w-0 flex-1 rounded-md border border-line bg-surface px-2 text-[12px]"
            value={fill.image.mode}
            onChange={(e) => run((ids) => imagePaintOps(ids, lookup, { mode: e.target.value as "fill" | "fit" | "tile" }, target))}
          >
            <option value="fill">{t("Fill|image")}</option>
            <option value="fit">{t("Fit")}</option>
            <option value="tile">{t("Tile")}</option>
          </select>
          <button type="button" className="h-7 rounded-md px-2 text-[12px] text-fg-muted hover:bg-surface-3" onClick={() => fileInput.current?.click()}>{t("Replace…")}</button>
        </div>
      )}
      {fill?.mesh && <MeshEditor fill={fill} run={run} target={target} lookup={lookup} />}
      {uploadError && <p role="alert" className="text-[12px] text-danger">{uploadError}</p>}
      {g && (
        <>
          {/* The side padding leaves room for the handles at the two ends. */}
          <div className="px-1.5 pb-2 pt-0.5" aria-hidden="true">
            <div className="relative h-6">
              <div className="absolute inset-0 overflow-hidden rounded-md shadow-[inset_0_0_0_1px_var(--line-strong)]">
                <div className="absolute inset-0" style={{ background: CHECKER }} />
                <div
                  className="absolute inset-0"
                  style={{ background: `linear-gradient(90deg, ${ordered.map((s) => `${css(s.color)} ${s.position * 100}%`).join(", ")})` }}
                />
              </div>
              {ordered.map((s, i) => (
                <span
                  key={i}
                  style={{ left: `${s.position * 100}%` }}
                  className="absolute top-full size-3.5 -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-full bg-surface shadow-[0_0_0_2px_var(--surface),0_0_0_3px_var(--line-strong),0_1px_3px_rgb(0_0_0/0.3)]"
                >
                  <span className="absolute inset-0" style={{ background: CHECKER }} />
                  <span className="absolute inset-0" style={{ background: css({ ...s.color, a: 1 }) }} />
                </span>
              ))}
            </div>
          </div>
          {g.stops.map((st, i) => (
            <StopRow
              key={i}
              positionLabel={i === 0 ? t("From position") : i === last ? t("To position") : t("Stop {n} position", { n: i + 1 })}
              removeLabel={i === 0 ? t("Remove From") : i === last ? t("Remove To") : t("Remove Stop {n}", { n: i + 1 })}
              position={st.position}
              onPosition={(v) => run((ids) => gradientStopPositionOps(ids, lookup, i, v / 100, target))}
              onRemove={last > 1 ? () => run((ids) => removeGradientStopOps(ids, lookup, i, target)) : undefined}
            >
              <ColorField
                label={i === 0 ? "From" : i === last ? "To" : t("Stop {n}", { n: i + 1 })}
                value={st.color}
                onCommit={(rgb) => run((ids) => gradientStopOps(ids, lookup, i, rgb, target))}
              />
            </StopRow>
          ))}
          <button
            type="button"
            className="self-start rounded px-1.5 py-0.5 text-[11px] text-fg-subtle hover:bg-surface-3"
            onClick={() => run((ids) => addGradientStopOps(ids, lookup, target))}
          >
            {t("+ Add stop")}
          </button>
          {(g.kind === "linear" || g.kind === "angular") && (
            <NumberField
              label="Angle"
              suffix="°"
              value={gradientAngleOf(fill, selectedBox())}
              onCommit={(v) => run((ids) => gradientAngleOps(ids, lookup, v, target))}
            />
          )}
        </>
      )}
    </div>
  );
}

// A stop row: the position (in %, editable) on the left, the color and a
// remove button. The two labels are the accessible names, already translated: each is a whole
// message ("From position", "Remove Stop 2"), because the stop's name moves within it by language.
function StopRow({
  positionLabel, removeLabel, position, onPosition, onRemove, children,
}: {
  positionLabel: string; removeLabel: string; position: number; onPosition: (percent: number) => void; onRemove?: () => void; children: ReactNode;
}) {
  return (
    <div className="flex items-center gap-2">
      {/* The label is only the field's name: written out, it took the whole field and hid the number. */}
      <div className="w-16 shrink-0">
        <NumberField label={positionLabel} glyph="" labelWidth="w-3" suffix="%" minValue={0} value={Math.round(position * 100)} onCommit={onPosition} />
      </div>
      <div className="min-w-0 flex-1">{children}</div>
      {onRemove && (
        <button type="button" aria-label={removeLabel} className="shrink-0 rounded px-1 text-fg-subtle hover:bg-surface-3" onClick={onRemove}>
          ×
        </button>
      )}
    </div>
  );
}

const hex = (c: { r: number; g: number; b: number }) =>
  `#${[c.r, c.g, c.b].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("")}`;
const fromHex = (h: string) => ({ r: parseInt(h.slice(1, 3), 16) / 255, g: parseInt(h.slice(3, 5), 16) / 255, b: parseInt(h.slice(5, 7), 16) / 255 });

/** A mesh's grid: its size and one color picker per point, laid out as the grid is on the shape. */
function MeshEditor({ fill, run, target, lookup }: { lookup: NodeLookup; fill: FillLite; run: (build: (ids: readonly string[]) => Op[]) => void; target: PaintTarget }) {
  const m = fill.mesh!;
  const { t } = useT();
  const sizes = [2, 3, 4, 5, 6];
  const pick = (label: MessageKey, short: MessageKey, value: number, set: (v: number) => void) => (
    <label className="flex items-center gap-1 text-[12px] text-fg-muted">
      {t(short)}
      <select aria-label={t(label)} className="h-7 rounded-md border border-line bg-surface px-1 text-[12px]" value={value} onChange={(e) => set(Number(e.target.value))}>
        {sizes.map((s) => <option key={s} value={s}>{s}</option>)}
      </select>
    </label>
  );
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        {pick("Mesh rows", "Rows", m.rows, (v) => run((ids) => meshSizeOps(ids, lookup, v, m.cols, target)))}
        {pick("Mesh columns", "Columns", m.cols, (v) => run((ids) => meshSizeOps(ids, lookup, m.rows, v, target)))}
      </div>
      <div role="group" aria-label={t("Mesh points")} className="grid gap-1" style={{ gridTemplateColumns: `repeat(${m.cols}, minmax(0, 1fr))` }}>
        {m.colors.map((c, i) => (
          <input
            key={i} type="color" aria-label={t("Mesh point {r},{c}", { r: Math.floor(i / m.cols) + 1, c: (i % m.cols) + 1 })}
            value={hex(c)}
            onChange={(e) => run((ids) => meshPointOps(ids, lookup, i, fromHex(e.target.value), target))}
            className="h-7 w-full cursor-pointer rounded border border-line bg-transparent p-0"
          />
        ))}
      </div>
    </div>
  );
}
