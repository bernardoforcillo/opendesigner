import { beforeEach, describe, expect, it } from "vitest";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { applyOp } from "@/store/applyOp";
import { useScene } from "@/store/store";
import { childrenOf } from "@/store/tree";
import { emptyScene, type SceneState } from "@/store/types";
import { DESIGN_TEMPLATES, PUBLISHING_TEMPLATES, TEMPLATES, templateById, templateOps, type Template } from "@/templates/catalog";
import { buildPaletteActions } from "@/ui/shell/paletteActions";

// Every command that edits the selection, run on the shapes of every template and undone: the document must be
// the one it was, field by field. Undo is written op by op, and what an op moves beyond what it names (an
// automatic layout, a cascade) is easy to forget: "Add auto layout" once lost the arrangement it replaced.

const sceneOf = (t: Template): SceneState => {
  let n = 0;
  const ops = templateOps(t, "doc", "page1", () => `id-${++n}`);
  const start = emptyScene("doc", t.docName);
  start.pages = [{ id: "page1", name: "Page 1" }];
  return ops.reduce((s, op) => applyOp(s, op), start);
};

// The document as plain data; what is undefined or false-by-absence is not a difference.
const plain = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(plain);
  if (v === null || typeof v !== "object") return v;
  return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, plain(x)]));
};
const documentOf = (s: SceneState) => ({
  nodes: Object.fromEntries([...s.nodes.ids()].sort().map((id) => [id, plain(s.nodes.at(id))])),
  flows: plain(s.flows), transitions: plain(s.transitions), clips: plain(s.clips), pages: plain(s.pages),
});
type Doc = ReturnType<typeof documentOf>;

const differences = (a: Doc, b: Doc): string[] => {
  const out: string[] = [];
  for (const id of new Set([...Object.keys(a.nodes), ...Object.keys(b.nodes)])) {
    const x = (a.nodes[id] ?? {}) as Record<string, unknown>;
    const y = (b.nodes[id] ?? {}) as Record<string, unknown>;
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
      if (JSON.stringify(x[k]) !== JSON.stringify(y[k])) out.push(`${id}.${k}: ${JSON.stringify(x[k])} -> ${JSON.stringify(y[k])}`);
    }
  }
  for (const k of ["flows", "transitions", "clips", "pages"] as const) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) out.push(k);
  return out;
};

const commands = buildPaletteActions({ tools: [], chooseTool: () => {}, modes: ["design"], publishing: true })
  // Creating a component has no op that takes it back yet (store/history.ts), and the clipboard is not the document.
  .filter((a) => /^(edit|align|arrange|text):/.test(a.id) && !["edit:undo", "edit:redo", "edit:selectAll", "edit:component", "edit:rename", "edit:copy", "edit:cut", "edit:paste"].includes(a.id));

const acted = new Map<string, number>();

const sync = { submit: (op: Op) => { useScene.getState().applyPending(op); useScene.getState().apply(op); } };

beforeEach(() => { useScene.getState().setSync(sync); });

describe("undo after every editing command", () => {
  for (const t of [...TEMPLATES, ...DESIGN_TEMPLATES, ...PUBLISHING_TEMPLATES]) {
    it(`${t.id}: gives the document back, and redo the change`, () => {
      const scene = sceneOf(t);
      const before = documentOf(scene);
      const page = scene.pages[0]!.id;
      const tops = childrenOf(scene, page).map((n) => n.id);
      const inside = tops.flatMap((id) => childrenOf(scene, id).map((n) => n.id));
      const deep = inside.flatMap((id) => childrenOf(scene, id).map((n) => n.id));
      const picks = [tops.slice(0, 1), tops.slice(0, 3), tops, inside.slice(0, 1), inside.slice(0, 3), inside.slice(-2), deep.slice(0, 1), deep.slice(0, 2), deep.slice(-1)].filter((p) => p.length > 0);
      const wrong: string[] = [];
      for (const selection of picks) {
        for (const c of commands) {
          useScene.getState().setScene(scene);
          useScene.setState({ currentPageId: page, selection, gesture: null, undoStack: [], redoStack: [], canUndo: false, canRedo: false });
          c.run();
          const steps = useScene.getState().undoStack.length;
          if (steps > 0) acted.set(c.id, (acted.get(c.id) ?? 0) + 1);
          const after = documentOf(useScene.getState().scene!);
          for (let i = 0; i < steps; i++) useScene.getState().undo();
          const d = differences(before, documentOf(useScene.getState().scene!));
          if (d.length > 0) wrong.push(`${c.id} on ${selection.join(",")}: ${d.slice(0, 3).join("; ")}`);
          for (let i = 0; i < steps; i++) useScene.getState().redo();
          const r = differences(after, documentOf(useScene.getState().scene!));
          if (r.length > 0) wrong.push(`redo ${c.id} on ${selection.join(",")}: ${r.slice(0, 3).join("; ")}`);
        }
      }
      expect(wrong).toEqual([]);
    });
  }

  // What needs something the templates do not have: made first, on shapes inside an automatic layout and loose ones.
  const run = (id: string) => commands.find((c) => c.id === id)!.run();
  const prepared: [string, () => void][] = [
    ["edit:ungroup", () => run("edit:group")],
    ["edit:flatten", () => run("edit:subtract")],
    ["edit:outline", () => {
      const st = useScene.getState();
      const stroke = [{ color: { r: 1, g: 0, b: 0, a: 1 }, weight: 6, align: "center" as const }];
      st.setScene({ ...st.scene!, nodes: st.selection.reduce((m, id) => m.set(id, { ...m.at(id)!, strokes: stroke }), st.scene!.nodes) });
    }],
    ["edit:variant", () => {
      const st = useScene.getState();
      const id = st.selection[0]!;
      st.setScene({ ...st.scene!, components: { ...st.scene!.components, comp: { rootNodeId: id, name: "Card" } } });
      useScene.setState({ selection: [id] });
    }],
    ["edit:detach", () => {
      const st = useScene.getState();
      const id = st.selection[0]!;
      const n = st.scene!.nodes.at(id)!;
      const master = { ...n, id: "master", parentId: st.currentPageId!, x: -500, y: -500, orderKey: "Zz" };
      const label = { ...n, id: "label", parentId: "master", x: 4, y: 4, orderKey: "a1", autoLayout: undefined };
      st.setScene({
        ...st.scene!,
        components: { ...st.scene!.components, comp: { rootNodeId: "master", name: "Card" } },
        nodes: st.scene!.nodes.set("master", master).set("label", label).set("inst", { ...n, id: "inst", orderKey: `${n.orderKey}V`, kind: "instance", autoLayout: undefined, clipsContent: false, instance: { componentId: "comp", overrides: [] } }),
      });
      useScene.setState({ selection: ["inst"] });
    }],
  ];
  for (const [id, prepare] of prepared) {
    it(`${id}, on what it needs`, () => {
      const wrong: string[] = [];
      for (const t of [templateById("auth")!, templateById("poster")!, templateById("brand-sheet")!]) {
        const scene = sceneOf(t);
        const page = scene.pages[0]!.id;
        for (const parent of [page, ...childrenOf(scene, page).map((n) => n.id)]) {
          const shapes = childrenOf(scene, parent).filter((n) => n.kind === "rect" || n.kind === "frame" || n.kind === "ellipse").map((n) => n.id).slice(0, 2);
          if (shapes.length === 0) continue;
          useScene.getState().setScene(scene);
          useScene.setState({ currentPageId: page, selection: id === "edit:outline" ? shapes.slice(0, 1) : shapes, gesture: null });
          prepare();
          useScene.setState({ undoStack: [], redoStack: [], canUndo: false, canRedo: false });
          const before = documentOf(useScene.getState().scene!);
          run(id);
          const steps = useScene.getState().undoStack.length;
          if (steps > 0) acted.set(id, 1);
          for (let i = 0; i < steps; i++) useScene.getState().undo();
          const d = differences(before, documentOf(useScene.getState().scene!));
          if (d.length > 0) wrong.push(`${t.id} ${shapes.join(",")}: ${d.slice(0, 4).join("; ")}`);
        }
      }
      expect(wrong).toEqual([]);
    });
  }

  it("each command really acted somewhere: a silent one proves nothing", () => {
    expect(commands.map((c) => c.id).filter((id) => !acted.has(id))).toEqual([]);
  });
});
