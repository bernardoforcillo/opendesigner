import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { useScene } from "@/store/store";
import { attachTextDrafts, dropTextDraft, keepTextDraft } from "@/store/textDraft";
import { emptyScene, type NodeLite } from "@/store/types";
import { makeSetTextOp } from "@/tools/ops";

const text = (content: string): NodeLite => ({
  id: "t1", parentId: "page1", orderKey: "a0", name: "", visible: true, opacity: 1, x: 0, y: 0, width: 100, height: 20, rotation: 0,
  fills: [], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false,
  text: { content, style: { fontFamily: "Inter", fontSize: 16, fontWeight: "400", lineHeight: 1.5, align: "left" } },
});
let doc = 0;
let sent: Op[];
let detach = () => {};
const content = () => useScene.getState().scene!.nodes.at("t1")!.text!.content;
const draft = { start: "hello", text: "hello world", paragraphStyles: [], runs: [] };

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  const scene = emptyScene(`doc-${++doc}`, "Untitled");
  scene.nodes = scene.nodes.set("t1", text("hello"));
  useScene.setState({ gesture: null, editingNodeId: null, connection: "connected", notice: null, lastError: null });
  useScene.getState().setScene(scene);
  sent = [];
  useScene.getState().setSync({ submit: (op: Op) => { sent.push(op); useScene.getState().applyPending(op); } });
});
afterEach(() => { detach(); vi.useRealTimers(); });

it("puts back the words the server never got, once connected again, as one step to undo", () => {
  detach = attachTextDrafts();
  useScene.setState({ connection: "reconnecting" });
  keepTextDraft(`doc-${doc}`, "t1", draft);
  const op = makeSetTextOp("t1", "hello world");
  useScene.getState().applyPending(op);
  useScene.getState().rejectPending(op.opId, "Failed to fetch");
  vi.advanceTimersByTime(10_000);
  expect(content()).toBe("hello");

  useScene.setState({ connection: "connected" });
  vi.advanceTimersByTime(2000);
  expect(content()).toBe("hello world");
  expect(useScene.getState().notice).toMatch(/put back/);
  expect(useScene.getState().lastError).toBeNull();
  useScene.getState().apply(sent[0]);
  useScene.getState().undo();
  vi.advanceTimersByTime(10_000);
  expect(content()).toBe("hello"); // the undo stands: the server had the words, the copy is gone
});

it("finds them again after a crash, in what the tab kept", () => {
  const id = `doc-${doc}`;
  sessionStorage.setItem(`opendesigner.textDrafts.${id}`, JSON.stringify({ t1: draft }));
  detach = attachTextDrafts();
  vi.advanceTimersByTime(2000);
  expect(content()).toBe("hello world");
});

it("does not write over what someone else has changed since, and gives up on words that are refused every time", () => {
  detach = attachTextDrafts();
  keepTextDraft(`doc-${doc}`, "t1", { ...draft, start: "something else" });
  useScene.setState({ notice: null });
  vi.advanceTimersByTime(5000);
  expect(sent).toHaveLength(0);

  useScene.getState().setSync({ submit: (op: Op) => { sent.push(op); useScene.getState().applyPending(op); useScene.getState().rejectPending(op.opId, "no"); } });
  keepTextDraft(`doc-${doc}`, "t1", draft);
  useScene.setState({ notice: null });
  vi.advanceTimersByTime(60_000);
  expect(sent).toHaveLength(3);
});

it("keeps nothing for a text left as it was", () => {
  keepTextDraft(`doc-${doc}`, "t1", draft);
  dropTextDraft(`doc-${doc}`, "t1");
  expect(sessionStorage.length).toBe(0);
});
