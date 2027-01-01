import { useEffect } from "react";
import { attachAudioPlayer } from "@/animation/audio/player";
import { Button as RacButton } from "react-aria-components";
import { cls } from "@/ui/ds";
import { AnimIcon, AnimIconButton } from "@/ui/ds/anim-parts";
import { SPEEDS, useTimeline } from "@/animation/timelineStore";
import { formatClock } from "@/animation/timelineLogic";
import type { ClipLite } from "@/store/types";
import { ClipSettingsButton } from "@/ui/timeline/ClipSettings";
import { SoundMenu } from "@/ui/timeline/SoundMenu";
import { canWrite, useAccess } from "@/rpc/access";
import { EffectTextDialog } from "@/ui/timeline/EffectTextDialog";
import { AddEffectMenu, AddPropertyMenu, PresetMenu } from "@/ui/timeline/menus";
import { useT } from "@/i18n";
import { useScrollFade } from "@/shared/hooks/useScrollFade";

// THE TRANSPORT: play/pause, stop, loop, speed, the current time, Record,
// the two actions that bring a layer into an animation (+ Property, Preset) and the
// clip settings. SPACE plays/pauses only with focus inside the
// timeline (see TimelinePanel): globally it stays the pan with the space bar.
export function Transport({ clip, playable = true }: { clip: ClipLite | null; playable?: boolean }) {
  const { t } = useT();
  const writable = canWrite(useAccess((s) => s.role));
  const playing = useTimeline((s) => s.playing);
  const loop = useTimeline((s) => s.loop);
  const speed = useTimeline((s) => s.speed);
  const record = useTimeline((s) => s.record);
  const playhead = useTimeline((s) => s.playhead);
  const tl = () => useTimeline.getState();
  const has = clip !== null;
  // The sound follows the timeline while this is on screen, for whoever plays it: in the Sound menu, only editors heard it.
  useEffect(() => attachAudioPlayer(), []);
  const strip = useScrollFade<HTMLDivElement>([writable, has, playable]);

  return (
    <div role="toolbar" aria-label={t("Transport")} className="flex shrink-0 items-start gap-1 border-b border-line px-2 py-1">
      {/* On a phone one line that scrolls sideways: wrapped, the buttons took the whole panel. The way out stays in sight. */}
      <div ref={strip.ref} style={strip.style} className="flex min-w-0 flex-1 flex-wrap items-center gap-1 max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:[scrollbar-width:none] max-sm:[&>*]:shrink-0">
      <AnimIconButton icon="chevronDown" label={t("Collapse the timeline")} size={24} onPress={() => tl().setCollapsed(true)} />
      <span className="mx-0.5 h-5 w-px bg-line" />
      {/* A document with no clip has nothing to play: what is left is what makes one. */}
      {playable && <>
      <AnimIconButton icon="skipStart" label={t("Go to start")} isDisabled={!has} onPress={() => tl().setPlayhead(0)} />
      <AnimIconButton
        icon={playing ? "pause" : "play"}
        label={playing ? t("Pause") : t("Play")}
        shortcut="Space"
        isDisabled={!has}
        selected={playing}
        onPress={() => tl().togglePlay()}
      />
      <AnimIconButton icon="stop" label={t("Stop")} isDisabled={!has} onPress={() => tl().stop()} />
      <AnimIconButton icon="loop" label={t("Repeat in loop")} isDisabled={!has} selected={loop} onPress={() => tl().setLoop(!loop)} />
      <div className="w-[64px] shrink-0">
        <select aria-label={t("Speed")} value={speed} onChange={(e) => tl().setSpeed(Number(e.target.value))} className={cls.select}>
          {SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}
        </select>
      </div>
      <output aria-label={t("Current time")} className="mx-1 min-w-[78px] rounded-md bg-surface-2 px-2 py-1 text-center text-[12px] tabular-nums text-fg">
        {formatClock(playhead)}
      </output>
      </>}

      {/* Someone who cannot edit plays the clip: recording, adding and the clip's settings are not offered. */}
      {writable && <>
      {/* RECORD: with the clip open, changes to x, y, rotation and opacity
          write keyframes at the playhead instead of changing the layer. */}
      {playable && <RacButton
        aria-label={t("Record")}
        aria-pressed={record}
        isDisabled={!has}
        onPress={() => tl().setRecord(!record)}
        className={
          "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium outline-none transition-colors " +
          "data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40 data-[focus-visible]:shadow-[var(--ring)] " +
          (record ? "bg-danger-soft text-danger" : "bg-surface-2 text-fg-muted hover:bg-surface-3 hover:text-fg")
        }
      >
        <AnimIcon name="record" size={12} className={record ? "text-danger" : ""} />
        {t("Record")}
      </RacButton>}

      {playable && <span className="mx-0.5 h-5 w-px bg-line" />}
      <AddPropertyMenu />
      <AddEffectMenu />
      <SoundMenu />
      <EffectTextDialog />
      <PresetMenu />
      </>}
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        {clip && writable && <ClipSettingsButton clip={clip} />}
        <AnimIconButton icon="x" label={t("Close the timeline")} shortcut="M" onPress={() => tl().setOpen(false)} />
      </div>
    </div>
  );
}
