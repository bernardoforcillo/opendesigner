import type { SceneState } from "@/store/types";
import { designKitOf, type DesignKit } from "@features/generate";

// ASK THE AGENT: the palette's free-text path. The editor has no model of its own (docs/generate.md): a
// connected agent reads and edits the document over MCP. This module turns what the person typed into a
// prompt that carries what they were looking at -- the document, the page, the mode, the selection and the
// design kit -- so the agent does not have to ask "which button?" before it can act.

const MAX_SELECTED = 20;

export interface IntentContext {
  docName: string;
  pageName: string;
  mode: string;
  /** The selected nodes, in selection order. */
  selection: { id: string; name: string; kind: string }[];
  /** How many are selected in all; `selection` is capped. */
  selectionCount: number;
  kit: DesignKit;
}

/** What the person has in front of them, read from the scene and the view state. */
export function intentContextOf(scene: SceneState | null, selection: readonly string[], currentPageId: string | null, mode: string): IntentContext {
  const page = scene?.pages.find((p) => p.id === currentPageId) ?? scene?.pages[0];
  const picked = selection.flatMap((id) => {
    const n = scene?.nodes.get(id);
    return n ? [{ id: n.id, name: n.name, kind: n.kind }] : [];
  });
  return {
    docName: scene?.name ?? "",
    pageName: page?.name ?? "",
    mode,
    selection: picked.slice(0, MAX_SELECTED),
    selectionCount: picked.length,
    kit: designKitOf(scene),
  };
}

const quoted = (names: string[]) => (names.length === 0 ? "(none)" : names.map((n) => `"${n}"`).join(", "));

/** The prompt for the connected agent. The request is the person's own words, passed through unchanged. */
export function buildIntentPrompt(request: string, ctx: IntentContext): string {
  const where = [ctx.docName && `document "${ctx.docName}"`, ctx.pageName && `page "${ctx.pageName}"`, ctx.mode && `${ctx.mode} mode`].filter(Boolean).join(", ");
  const selected =
    ctx.selectionCount === 0
      ? "Nothing is selected: if the request says \"this\" or \"it\", find the node with the tools instead of guessing."
      : `Selected (${ctx.selectionCount}): ${ctx.selection.map((s) => `${s.kind} "${s.name}" (${s.id})`).join(", ")}${ctx.selectionCount > ctx.selection.length ? ", ..." : ""}. "this", "it" and "these" mean the selection.`;
  const lines = [
    "Do this in the open opendesigner document, through the opendesigner MCP tools:",
    `Request: ${request.trim()}`,
    where && `Where the person is: ${where}.`,
    selected,
    `Design kit -- components: ${quoted(ctx.kit.components)}; color variables: ${quoted(ctx.kit.colorVariables)}; text styles: ${quoted(ctx.kit.textStyles)}.`,
    "How to work:",
    "- Read before you write: get_node, find_objects or inspect_document. list_editor_commands names what the editor itself can run (exports, tables, find and change), and batch runs several of them in one round trip.",
    "- Prefer the kit to literals: a color is a color variable, a text takes a text style, a repeated part is a component instance.",
    "- Every edit is an undo step for the person, so make the smallest change that does what was asked, then say what you changed (by node name).",
    "- If the request is ambiguous or would delete or overwrite something, ask first. Sharing and protecting a document are left to the person: do not attempt them.",
    "- Finish with review_design when you changed a screen, and report anything it flags.",
  ];
  return lines.filter((l): l is string => typeof l === "string" && l !== "").join("\n");
}
