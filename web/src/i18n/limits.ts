import { plainText } from "@/i18n/core";
import { propertyText } from "@/i18n/changes";
import type { MessageKey, Translator } from "@/i18n";

// WHAT AN IMPORT OR AN EXPORT LEFT OUT, in the reader's language. The importers (and the server, for .fig) write these
// sentences in English, with the names and counts already in: an agent reads them as they are. A fixed sentence is a
// message key by itself; one that carries values is recognised from the key it was made from.

const WITH_VALUES: readonly MessageKey[] = [
  "{name} not supported: ignored",
  'paint "{name}" not found',
  'color "{name}" not recognized',
  'gradient with spreadMethod="{name}": rendered as "pad"',
  '<use> to "{name}" which does not exist',
  "{n} images not uploaded: placeholder in its place",
  "{n} embedded fonts were added (subsets: they only have the characters the PDF uses; check the licence)",
  "fonts matched by name only: {list}",
  "{name} (already in the document)",
  "{n} {kind} layers were not imported (that kind is not supported)",
  "{n} instances were imported as plain frames: their component link is not kept",
  '"{name}" ({kind}) has no readable path and was imported as a rectangle',
  "{kind} layers were imported as frames (their special behaviour is not kept)",
  "a {kind} fill was left out (not supported)",
  "an image could not be stored ({reason}) and its fill is grey",
  '"{name}" is new on the branch but its parent no longer exists in the original',
  '"{name}": clipping changed on the branch and is not merged',
  '"{name}": its shape changed on the branch and is not merged',
  '"{name}": {what} changed on the branch and is not merged',
  "{n} variables belong to collections that are not in the file (library variables) and were left out",
  "{n} variables of a type this editor has no counterpart for ({list}) were left out",
  "{n} variables alias other variables in only some modes or to different ones per mode: they were imported with the values they resolve to",
  "{n} variable values could not be resolved (an alias to a variable that is not in the file, or a cycle) and were left out",
  "{n} variable bindings were not imported ({list}): the layers keep the values they show",
];

/** The sentence with its values as groups; its singular too, which TypeScript's importers write. */
const patterns = WITH_VALUES.map((key) => {
  const names: string[] = [];
  const source = plainText(key).split(/(\{\w+\})/).map((part) => {
    const name = /^\{(\w+)\}$/.exec(part)?.[1];
    if (name === undefined) return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    names.push(name);
    return name === "n" ? "(\\d+)" : "(.+)";
  }).join("").replace("images not", "images? not").replace("fonts were added", "fonts? (?:was|were) added");
  return { key, names, re: new RegExp(`^${source}$`, "s") };
});

export function limitText(tr: Translator, sentence: string): string {
  // A warning raised more than once carries its count at the end: "… (3×)".
  const times = / \(\d+×\)$/.exec(sentence)?.[0] ?? "";
  const text = times ? sentence.slice(0, -times.length) : sentence;
  const fixed = tr.tx(text);
  if (fixed !== text) return fixed + times;
  for (const { key, names, re } of patterns) {
    const m = re.exec(text);
    if (!m) continue;
    const shown = (name: string, value: string) =>
      name === "list" ? value.split(", ").map((x) => limitText(tr, x)).join(", ") : name === "what" ? propertyText(tr, value) : value;
    const vars = Object.fromEntries(names.map((name, i) => [name, shown(name, m[i + 1]!)]));
    return (vars.n === undefined ? tr.t(key, vars) : tr.tn(key, Number(vars.n), vars)) + times;
  }
  return sentence;
}

/** Several of them, as one list. */
export const limitList = (tr: Translator, sentences: readonly string[]): string => sentences.map((s) => limitText(tr, s)).join("; ");
