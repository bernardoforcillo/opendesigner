import { useState } from "react";
import { Button as RacButton, Dialog, DialogTrigger, Popover } from "react-aria-components";
import { usePresence, peerColor, saveNickname } from "@/store/presence";
import { Button, Icon } from "@/ui/ds";
import { useT } from "@/i18n";

// How many avatars are shown before the "+N": in the top bar space is tight.
const MAX_AVATARS = 4;

/**
 * Nickname, who is here and the button to invite. No accounts: everyone
 * picks their own name and it is only a label for the session.
 *
 * Avatars overlap with a ring in the bar's color (so they
 * read even one on top of another); the nickname is a pill editable
 * inline -- it stays an <input> with the same accessible name, but at rest it has no
 * frame and lights up on hover and focus.
 */
export function PresenceBar({
  nickname, onNickname, compact = false,
}: {
  nickname: string;
  onNickname: (n: string) => void;
  // In the dock: the avatars are a single "People" button that opens a popover with
  // the nickname and the link to share -- three controls become one.
  compact?: boolean;
}) {
  const peers = usePresence((s) => s.peers);
  const [draft, setDraft] = useState(nickname);
  const [copied, setCopied] = useState(false);
  const others = Object.values(peers);
  const { t, tn } = useT();

  const commit = () => {
    const n = draft.trim();
    if (n === "") { setDraft(nickname); return; }
    if (n !== nickname) { saveNickname(n); onNickname(n); }
  };

  const share = async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // No clipboard (http outside localhost): the link is in the
      // address bar anyway, which is exactly what would be copied.
      window.prompt(t("Copy this link and send it to whoever you want to invite:"), location.href);
    }
  };

  const shown = others.slice(0, MAX_AVATARS);
  const extra = others.length - shown.length;

  const avatars = (
    <div role="list" aria-label={t("People in the document")} className="flex items-center -space-x-1.5">
      {shown.map((p) => (
        <div
          key={p.clientId}
          role="listitem"
          title={p.nickname}
          aria-label={p.nickname}
          style={{ backgroundColor: peerColor(p.clientId) }}
          className="flex h-6 w-6 select-none items-center justify-center rounded-full text-[11px] font-semibold text-white ring-2 ring-surface"
        >
          {p.nickname.slice(0, 1).toUpperCase()}
        </div>
      ))}
      {extra > 0 && (
        <div
          role="listitem"
          aria-label={tn("{n} more people", extra)}
          className="flex h-6 min-w-6 select-none items-center justify-center rounded-full bg-surface-3 px-1 text-[10px] font-semibold text-fg-muted ring-2 ring-surface"
        >
          {`+${extra}`}
        </div>
      )}
    </div>
  );
  const nameField = (
    <span className="relative block">
      <Icon name="user" size={13} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-fg-subtle" />
      <input
        aria-label={t("Your nickname")}
        value={draft}
        maxLength={32}
        spellCheck={false}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
        className={`h-7 ${compact ? "w-full" : "w-28"} rounded-full border border-transparent bg-transparent pl-6 pr-2 text-[12px] font-medium text-fg hover:border-line-strong hover:bg-surface-2 focus:border-accent focus:bg-surface focus:outline-none`}
      />
    </span>
  );
  const shareButton = (
    <Button
      variant="secondary"
      icon={copied ? "check" : "link"}
      onPress={share}
      aria-label={copied ? t("Link copied") : t("Share")}
      className={copied ? "text-ok" : ""}
    >
      {/* Below 1600px of window width only the icon remains: the dock must fit. */}
      <span className={compact ? "" : "max-[1600px]:hidden"}>{copied ? t("Link copied") : t("Share")}</span>
    </Button>
  );

  if (compact) {
    return (
      <DialogTrigger>
        <RacButton
          aria-label={`${t("People")}: ${others.length + 1}`}
          className="flex h-9 items-center gap-1.5 rounded-lg px-2 text-fg-muted outline-none hover:bg-surface-3 hover:text-fg focus-visible:shadow-[var(--ring)]"
        >
          <div className="flex items-center -space-x-1.5">
            {/* You: your initial, then the others (avatars below). */}
            <span
              aria-hidden="true"
              title={nickname}
              className="flex h-6 w-6 select-none items-center justify-center rounded-full bg-accent text-[11px] font-semibold text-accent-fg ring-2 ring-surface"
            >
              {(nickname.trim()[0] ?? "?").toUpperCase()}
            </span>
            {others.length > 0 && avatars}
          </div>
          <span className="text-[12px] font-medium tabular-nums">{others.length + 1}</span>
        </RacButton>
        <Popover placement="top" offset={10} className="w-[248px] overflow-y-auto rounded-xl glass p-3 text-fg">
          <Dialog aria-label={t("People")} className="flex flex-col gap-3 outline-none">
            <div className="flex flex-col gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-fg-subtle">{t("You")}</span>
              {nameField}
            </div>
            {others.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-fg-subtle">{t("In the document · {n}", { n: others.length })}</span>
                <ul className="flex flex-col gap-1">
                  {others.map((p) => (
                    <li key={p.clientId} className="flex items-center gap-2 text-[13px]">
                      <span style={{ backgroundColor: peerColor(p.clientId) }} className="flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-semibold text-white">
                        {p.nickname.slice(0, 1).toUpperCase()}
                      </span>
                      <span className="truncate">{p.nickname}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {shareButton}
          </Dialog>
        </Popover>
      </DialogTrigger>
    );
  }

  return (
    <div className="flex items-center gap-2">
      {avatars}
      {nameField}
      {shareButton}
    </div>
  );
}
