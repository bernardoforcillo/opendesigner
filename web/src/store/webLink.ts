import type { NodeLite } from "@/store/types";

// The two properties of a node that say something to who does not see it drawn: the address it leads to and the
// alternative text of a picture. Read by the PDF, the EPUB (export/) and the generated code (internal/codegen/links.go).
export const META_LINK = "link.url";
export const META_ALT = "alt";

/**
 * What a person typed as an address, completed: "x.com" is a site, "me@x.com" an e-mail. "" takes the link off;
 * null is not an address a page may open (a `javascript:` one, or words). A {{Field}} is filled by the data merge.
 */
export function webAddress(typed: string): string | null {
  const v = typed.trim();
  if (v === "" || v.includes("{{")) return v;
  if (/[\s\u0000-\u001f\u007f]/.test(v.replace(/^tel:/i, "")) && !/^tel:/i.test(v)) return null;
  if (/^https?:\/\/[^/?#]+/i.test(v) || /^mailto:.+/i.test(v)) return v;
  if (/^tel:.+/i.test(v)) return v.replace(/\s+/g, "");
  if (/^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/.test(v)) return `mailto:${v}`;
  if (/^\+?[\d-]{6,}$/.test(v)) return `tel:${v}`;
  if (/^(localhost|[^\s/:?#@]+\.[^\s/:?#@.]+)(:\d+)?([/?#].*)?$/i.test(v)) return `https://${v}`;
  return null;
}

/** The address a layer leads to in a file: null without one, for one no page may open, and for a {{Field}} nobody filled. */
export function linkOf(n: Pick<NodeLite, "meta">): string | null {
  const v = webAddress(n.meta?.[META_LINK] ?? "");
  return v && !v.includes("{{") ? v : null;
}

/** The same for a file that has no containers: a layer leads where it says or, failing that, where the nearest one around it does. */
export function linkAround(nodes: { get(id: string): NodeLite | undefined }, n: NodeLite): string | null {
  for (let cur: NodeLite | undefined = n, guard = 0; cur && guard < 64; cur = nodes.get(cur.parentId), guard++) {
    const link = linkOf(cur);
    if (link) return link;
  }
  return null;
}
