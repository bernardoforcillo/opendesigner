import { fxDef } from "@/animation/fx/library";
import { useTimeline } from "@/animation/timelineStore";
import { useT } from "@/i18n";
import { useRenderer } from "@/store/rendererChoice";
import type { ClipLite } from "@/store/types";
import { Button } from "@/ui/ds";

/** Whether `clip` has an effect that is seen (the audio ones are heard, whatever draws). */
const hasVisibleEffect = (clip: ClipLite): boolean =>
  clip.tracks.some((t) => {
    const def = fxDef(/^fx\.(ec\.[a-z0-9]+\.[a-z0-9]+)\./.exec(t.prop)?.[1] ?? "");
    return !!def && !def.audio;
  });

/**
 * Effects are drawn by the GPU renderer alone, and the CPU one is the default: an effect was added, its track appeared,
 * and the canvas stayed as it was with no word why.
 */
export function EffectsNote({ clip }: { clip: ClipLite }) {
  const { t } = useT();
  const choice = useRenderer((s) => s.choice);
  const failed = useRenderer((s) => s.status === "error");
  const turnOn = () => {
    useRenderer.getState().setChoice("gpu");
    // The clip as it is at the playhead: at rest it shows no effect at all.
    useTimeline.getState().setPlayhead(useTimeline.getState().playhead);
  };
  if (choice === "gpu" || !hasVisibleEffect(clip)) return null;
  return (
    <div role="status" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-3 py-1.5 text-[12px] leading-snug text-warn">
      <span className="min-w-0 flex-[1_1_220px]">
        {failed ? t("The GPU renderer did not start here, so the canvas does not show the effects.") : t("The canvas does not show the effects yet: they need the GPU renderer, about 7 MB to download the first time.")}
      </span>
      <Button onPress={turnOn}>{failed ? t("Retry") : t("Turn on the GPU renderer")}</Button>
    </div>
  );
}
