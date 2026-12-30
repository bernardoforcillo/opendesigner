import type { MessageKey, Translator } from "@/i18n";

// THE DESIGN REVIEW IN THE READER'S LANGUAGE. The server (internal/review) writes each finding as an
// English sentence with the values inside, for agents and the command line. Here the values are read
// back and the sentence is said again; one that is not recognised shows as the server wrote it.
// reviewText.test.ts holds these patterns against the server's own format strings.

const RULES: Record<string, { label: MessageKey; pattern: RegExp; key: MessageKey }> = {
  contrast: {
    label: "Contrast",
    pattern: /contrast is (?<ratio>[\d.]+):1, below the (?<min>[\d.]+):1 minimum \((?<fg>\S+) on (?<bg>\S+)\)$/,
    key: "Contrast is {ratio}:1, below the minimum of {min}:1 ({fg} on {bg}).",
  },
  "touch-target": {
    label: "Tap target",
    pattern: /^tap target is (?<size>\S+), below (?<min>\S+)$/,
    key: "This tap target is {size}: at least {min} is needed.",
  },
  token: {
    label: "Variables",
    pattern: /^\S+ (?<color>\S+) matches the token "(?<name>.*)" but is not bound to it$/,
    key: "{color} is the value of the variable “{name}” but is not linked to it.",
  },
  "near-color": {
    label: "Similar colors",
    pattern: /^color (?<color>\S+) is a few steps from (?<main>\S+), which is used (?<n>\d+) times/,
    key: "{color} is almost {main}, used {n} times: use the same one.",
  },
  "near-size": {
    label: "Similar sizes",
    pattern: /^font size (?<value>\S+) is one step from (?<main>\S+), which is used (?<n>\d+) times$/,
    key: "Font size {value} is one step from {main}, used {n} times.",
  },
  "near-radius": {
    label: "Similar corners",
    pattern: /^corner radius (?<value>\S+) is close to (?<main>\S+), which is used (?<n>\d+) times$/,
    key: "Corner radius {value} is close to {main}, used {n} times.",
  },
  unstyled: {
    label: "No text style",
    pattern: /^text has no text style, though the document defines (?<n>\d+)$/,
    key: "This text has no text style, although the document defines {n}.",
  },
};

/** The name of a rule for people ("touch-target" is what an agent filters by). */
export function reviewRule(rule: string, tr: Translator): string {
  const r = RULES[rule];
  return r ? tr.t(r.label) : rule;
}

export function reviewText(issue: { rule: string; message: string }, tr: Translator): string {
  const r = RULES[issue.rule];
  const said = r?.pattern.exec(issue.message)?.groups;
  return r && said ? tr.t(r.key, said) : issue.message;
}
