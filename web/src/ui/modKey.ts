// HOW A SHORTCUT IS WRITTEN on this machine. The editor listens for Cmd on a Mac and Ctrl elsewhere; a hint
// that shows "⌘Z" to someone on Windows or Linux names a key their keyboard does not have.
export const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform ?? "");

/** The platform's command modifier, ready to be followed by a key: "⌘" or "Ctrl+". */
export const MOD = IS_MAC ? "⌘" : "Ctrl+";

/** A shortcut with the command modifier, e.g. `modKey("Z")` or `modKey("Z", true)` for the shifted one. */
export function modKey(key: string, shift = false, mac = IS_MAC): string {
  return mac ? `${shift ? "⇧" : ""}⌘${key}` : `Ctrl+${shift ? "⇧" : ""}${key}`;
}
