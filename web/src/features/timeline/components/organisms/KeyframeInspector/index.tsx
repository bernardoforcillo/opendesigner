import { AnimIconButton } from "@/ui/ds/anim-parts";
import { NumberField } from "@/ui/fields/NumberField";
import { useScene } from "@/store/store";
import type { ClipLite } from "@/store/types";
import { commitClip, useTimeline } from "@/animation/timelineStore";
import {
  propLabel, propUnit, deleteKeyframes, duplicateKeyframes, updateKeyframe, type KeyRef,
} from "@/animation/timelineLogic";
import { EasingEditor } from "@/ui/timeline/EasingEditor";
import { useT } from "@/i18n";
import { modKey } from "@/ui/modKey";

// THE INSPECTOR of the selected keyframe (right column of the timeline): time,
// value, easing with the mini-curve, duplicate and delete. Every change is ONE SetClip.
export function KeyframeInspector({ clip, selection }: { clip: ClipLite; selection: KeyRef[] }) {
  // NumberField translates its own label. A built-in property name is a catalog key (`tx`).
  const { t, tn, tx } = useT();
  const scene = useScene((s) => s.scene);
  const refs = selection.filter((r) => clip.tracks[r.track]?.keyframes[r.key]);
  if (refs.length === 0) return null;

  const del = () => {
    commitClip(deleteKeyframes(clip, refs));
    useTimeline.getState().select([]);
  };
  const dup = () => {
    const r = duplicateKeyframes(clip, refs, useTimeline.getState().playhead);
    commitClip(r.clip);
    useTimeline.getState().select(r.sel);
  };
  const actions = (
    <div className="flex shrink-0 items-center gap-0.5">
      <AnimIconButton icon="copy" label={t("Duplicate the keyframes at the playhead")} shortcut={modKey("D")} size={24} onPress={dup} />
      <AnimIconButton icon="trash" label={t("Delete the keyframes")} shortcut="Del" size={24} onPress={del} />
    </div>
  );

  if (refs.length > 1) {
    return (
      <aside aria-label={t("Selected keyframes")} className="relative flex w-60 shrink-0 flex-col gap-2 overflow-y-auto border-l border-line p-3">
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 text-[13px] font-medium text-fg">{tn("{n} keyframes selected", refs.length)}</p>
          {actions}
        </div>
        <p className="text-[12px] leading-snug text-fg-subtle">{t("Drag one to move them together. Shift releases snapping.")}</p>
      </aside>
    );
  }

  const ref = refs[0];
  const tr = clip.tracks[ref.track];
  const kf = tr.keyframes[ref.key];
  const node = scene?.nodes.get(tr.nodeId);
  const unit = propUnit(tr.prop);
  const edit = (patch: Partial<typeof kf>) => {
    const r = updateKeyframe(clip, ref, patch);
    commitClip(r.clip);
    useTimeline.getState().select([r.ref]);
  };
  const seg = ref.key < tr.keyframes.length - 1;

  return (
    <aside aria-label={t("Keyframe")} className="relative flex w-60 shrink-0 flex-col gap-2 overflow-y-auto border-l border-line p-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium text-fg">{node?.name.trim() ? node.name : tr.nodeId}</p>
          <p className="truncate text-[11px] text-fg-subtle">{t("{prop} · keyframe {n} of {total}", { prop: propLabel(tr.prop, (id) => scene?.nodes.get(id)?.name, tx), n: ref.key + 1, total: tr.keyframes.length })}</p>
        </div>
        {actions}
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <NumberField label="Time" glyph="T" suffix="ms" minValue={0} value={kf.time} onCommit={(v) => edit({ time: v })} />
        <NumberField
          label="Value"
          glyph="V"
          suffix={unit}
          minValue={tr.prop === "opacity" || tr.prop === "draw" ? 0 : undefined}
          value={kf.value}
          onCommit={(v) => edit({ value: v })}
        />
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-[11px] font-medium text-fg-subtle">{t("Curve to the next one")}</span>
        {seg ? (
          <EasingEditor value={kf.easing} onCommit={(easing) => edit({ easing })} />
        ) : (
          <p className="text-[12px] leading-snug text-fg-subtle">{t("Last keyframe: no segment after it.")}</p>
        )}
      </div>
    </aside>
  );
}
