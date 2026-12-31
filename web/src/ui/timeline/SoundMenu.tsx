import { useEffect, useRef, useState } from "react";
import { shownError } from "@/i18n/errors";
import { Button as RacButton, Menu, MenuItem, MenuTrigger, Popover } from "react-aria-components";
import { AnimIcon } from "@/ui/ds/anim-parts";
import { useScene } from "@/store/store";
import { NumberInput } from "@/shared/components/atoms/NumberInput";
import { attachAudioFile, removeAudio, setAudioStart } from "@/animation/audio/attach";
import { soundOf } from "@/animation/audio/library";
import { useT } from "@/i18n";

// "Sound": attach an audio file to the selected layer (the audio effects work on it and it plays with the timeline), take it off, or say
// when it starts. The player itself is mounted by the transport, which people who only look have too. See animation/audio.

const TRIGGER =
  "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-surface-2 px-2 text-[12px] font-medium text-fg outline-none " +
  "border border-line transition-colors hover:bg-surface-3 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40 " +
  "data-[focus-visible]:shadow-[var(--ring)]";
const POPOVER = "z-50 min-w-[210px] overflow-y-auto rounded-xl glass p-1 text-[13px] text-fg";
const ITEM =
  "flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 outline-none data-[focused]:bg-surface-3 data-[hovered]:bg-surface-3 " +
  "data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40";

export function SoundMenu() {
  // Under another name: the status effect below has a local `t` (its timer).
  const i18n = useT();
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  const node = scene && selection.length > 0 ? scene.nodes.get(selection[0]) : undefined;
  const sound = soundOf(node);
  const input = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (status === "") return;
    const t = setTimeout(() => setStatus(""), 6000);
    return () => clearTimeout(t);
  }, [status]);

  const onFile = async (file: File | undefined) => {
    if (!file || !node) return;
    setBusy(true);
    setStatus(i18n.t("Uploading {name}…", { name: file.name }));
    try {
      await attachAudioFile(file, node.id);
      setStatus(i18n.t("Sound attached to {name}.", { name: node.name.trim() !== "" ? node.name : node.kind }));
    } catch (e) {
      setStatus(shownError(e, i18n.t("Could not attach the sound.")));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <>
      <MenuTrigger>
        <RacButton aria-label={i18n.t("Sound")} isDisabled={!node || busy} className={TRIGGER}>
          <AnimIcon name="curve" size={12} />
          {i18n.t("Sound")}
        </RacButton>
        <Popover placement="bottom start" offset={6} className={POPOVER}>
          <Menu
            aria-label={i18n.t("Sound of the layer")}
            className="outline-none"
            onAction={(k) => {
              if (k === "attach") input.current?.click();
              else if (k === "remove" && node) { removeAudio(node.id); setStatus(i18n.t("Sound removed.")); }
            }}
          >
            <MenuItem id="attach" textValue={i18n.t("Attach a sound file…")} className={ITEM}>{sound ? i18n.t("Replace the sound file…") : i18n.t("Attach a sound file…")}</MenuItem>
            <MenuItem id="remove" isDisabled={!sound} textValue={i18n.t("Remove the sound")} className={ITEM}>
              {i18n.t("Remove the sound")}
              {sound && <span className="ml-auto max-w-[110px] truncate text-[11px] text-fg-subtle">{sound.name}</span>}
            </MenuItem>
          </Menu>
          <p className="max-w-[240px] px-2 py-1 text-[11px] leading-snug text-fg-subtle">{i18n.t("WAV, MP3, Ogg, FLAC or M4A. It plays with the timeline; the Audio effects change it.")}</p>
        </Popover>
      </MenuTrigger>
      {node && sound && (
        <label className="inline-flex h-7 shrink-0 items-center gap-1.5 text-[12px] text-fg-muted">
          {i18n.t("Sound starts at")}
          <NumberInput
            key={node.id} value={sound.startMs} min={0} onLeave onChange={(ms) => setAudioStart(node.id, ms)}
            className="h-7 w-14 rounded-md bg-surface-2 px-1.5 text-right text-fg outline-none focus-visible:shadow-[var(--ring)]"
          />
          ms
        </label>
      )}
      <input ref={input} type="file" accept="audio/*,.wav,.mp3,.ogg,.flac,.m4a" aria-label={i18n.t("Sound file")} className="hidden" onChange={(e) => void onFile(e.target.files?.[0])} />
      {status !== "" && <span role="status" className="max-w-[220px] truncate text-[11px] text-fg-subtle">{status}</span>}
    </>
  );
}
