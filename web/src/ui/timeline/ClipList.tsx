import { useMemo } from "react";
import { Button as RacButton } from "react-aria-components";
import { Badge, Icon } from "@/ui/ds";
import { AnimIconButton } from "@/ui/ds/anim-parts";
import { useScene } from "@/store/store";
import { canWrite, useAccess } from "@/rpc/access";
import { useTimeline, createClip, duplicateClipOp, removeClip } from "@/animation/timelineStore";
import { clipsForSelection, formatTime } from "@/animation/timelineLogic";
import { TRIGGER_LABELS } from "@/ui/timeline/labels";
import { useT } from "@/i18n";

// THE DOCUMENT'S CLIP LIST (left column of the timeline): choosing
// a clip opens it in the editor; creating, duplicating, deleting are ONE op each
// (one undo step). The "of the selection" filter limits the list to the clips that
// concern the screen or group being worked on.
export function ClipList() {
  const { t, tn, tx } = useT();
  const writable = canWrite(useAccess((s) => s.role));
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  const clipId = useTimeline((s) => s.clipId);
  const filter = useTimeline((s) => s.filterToSelection);
  const clips = useMemo(
    () => (scene ? (filter ? clipsForSelection(scene, selection) : clipsForSelection(scene, [])) : []),
    [scene, selection, filter],
  );
  const total = scene ? Object.keys(scene.clips).length : 0;
  const open = (id: string) => useTimeline.getState().openClip(id);

  return (
    <section aria-label={t("Clip")} className="flex h-full w-52 shrink-0 flex-col border-r border-line max-sm:h-auto max-sm:max-h-24 max-sm:w-full max-sm:border-r-0 max-sm:border-b">
      <header className="flex h-8 shrink-0 items-center gap-1 pl-3 pr-1.5">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-fg-subtle">{t("Clip")}</h3>
        <span className="text-[11px] tabular-nums text-fg-subtle">{total}</span>
        <div className="ml-auto flex items-center gap-0.5">
          <AnimIconButton
            icon="layers"
            label={filter ? t("Show all clips") : t("Only the selection's clips")}
            size={24}
            selected={filter}
            onPress={() => useTimeline.getState().setFilterToSelection(!filter)}
          />
          {writable && <AnimIconButton
            icon="plus"
            label={t("New clip")}
            size={24}
            onPress={() => scene && createClip(scene, useScene.getState().selection)}
          />}
        </div>
      </header>
      <ul className="relative min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5" aria-label={t("Clip list")}>
        {clips.length === 0 && (
          <li className="px-2 py-3 text-[12px] leading-snug text-fg-subtle">
            {total === 0 ? t("No clips. Create one with +.") : t("No clips for the selection.")}
          </li>
        )}
        {clips.map((c) => {
          const current = c.id === clipId;
          return (
            <li key={c.id} className="group/clip relative">
              <RacButton
                aria-current={current ? "true" : undefined}
                onPress={() => open(c.id)}
                className={
                  "flex w-full flex-col items-start gap-0.5 rounded-md px-2 py-1.5 text-left outline-none data-[focus-visible]:shadow-[var(--ring)] " +
                  (current ? "bg-accent-soft" : "hover:bg-surface-3")
                }
              >
                <span className={`flex w-full items-center gap-1.5 text-[13px] font-medium ${current ? "text-accent" : "text-fg"}`}>
                  <Icon name="play" size={10} className="shrink-0" />
                  <span className="truncate">{c.name.trim() !== "" ? c.name : t("Unnamed")}</span>
                </span>
                {/* The open clip keeps room for its two buttons: over the name, they hid half of it. */}
                <span className={`flex w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 pl-[18px] text-[11px] text-fg-subtle ${current && writable ? "pr-12" : ""}`}>
                  <Badge tone={c.trigger === "loop" ? "flow" : "neutral"} className="min-w-0"><span className="truncate">{tx(TRIGGER_LABELS[c.trigger || "manual"] ?? c.trigger)}</span></Badge>
                  <span className="shrink-0 tabular-nums">{formatTime(c.duration)}</span>
                  <span className="shrink-0 tabular-nums">{tn("{n} tracks", c.tracks.length)}</span>
                </span>
              </RacButton>
              {current && scene && writable && (
                <span className="absolute bottom-1 right-1 flex items-center gap-0.5">
                  <AnimIconButton icon="copy" label={t("Duplicate the clip")} size={22} onPress={() => duplicateClipOp(scene, c.id)} />
                  <AnimIconButton icon="trash" label={t("Delete the clip")} size={22} onPress={() => removeClip(c.id)} />
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
