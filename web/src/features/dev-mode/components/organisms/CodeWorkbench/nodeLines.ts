/** The lines, from 0 and both included, that the code of a design node takes in a generated file. */
export interface LineRange { from: number; to: number }

const indentOf = (line: string) => line.length - line.trimStart().length;

/**
 * Where the element of `nodeId` is in `text`. Every target writes `data-node-id="<id>"`: in the opening tag (React,
 * HTML, Leptos), or in a comment over the element (SwiftUI, Compose). The code is indented, so the element ends
 * before the first line that is neither deeper than its start nor the closing of it.
 */
export function linesOfNode(text: string, nodeId: string): LineRange | null {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => l.includes(`data-node-id="${nodeId}"`));
  return at < 0 ? null : elementAt(lines, at);
}

/** The lines of the element whose id is written on line `at`. */
function elementAt(lines: string[], at: number): LineRange {
  const comment = lines[at].trimStart().startsWith("//");
  let from = at;
  // The tag opens on a line of its own when it has several attributes.
  while (!comment && from > 0 && !lines[from].trimStart().startsWith("<")) from--;
  const indent = indentOf(lines[from]);
  let to = comment ? Math.min(at + 1, lines.length - 1) : at;
  for (let i = to + 1; i < lines.length; i++) {
    const line = lines[i].trimStart();
    if (line === "") continue;
    const level = indentOf(lines[i]);
    if (level < indent || (level === indent && !/^(<\/|\/>|>|[)}\].])/.test(line))) break;
    to = i;
    if (level === indent && /^(<\/|\/>)/.test(line)) break;
  }
  return { from, to };
}

/** The node whose element line `line` (from 0) belongs to: the innermost one. Null outside the elements. */
export function nodeAtLine(text: string, line: number): string | null {
  const lines = text.split("\n");
  // An element is written before what is inside it, so the nearest id above is the innermost. One line further: the
  // id follows the line that opens the tag.
  for (let at = Math.min(line + 1, lines.length - 1); at >= 0; at--) {
    const id = /data-node-id="([^"]+)"/.exec(lines[at])?.[1];
    if (!id) continue;
    const { from, to } = elementAt(lines, at);
    if (from <= line && line <= to) return id;
  }
  return null;
}
