import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import { LinkControls } from "@features/editor/components/molecules/LinkControls";
import { useScene } from "@/store/store";
import { emptyScene, type NodeLite } from "@/store/types";

const node = (id: string, over: Partial<NodeLite> = {}): NodeLite => ({
  id, parentId: "page1", orderKey: "a0", name: id, visible: true, opacity: 1, x: 0, y: 0, width: 100, height: 40, rotation: 0,
  fills: [], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false, ...over,
});
const meta = (id: string) => useScene.getState().scene!.nodes.at(id)!.meta ?? {};
const select = (...ids: string[]) => useScene.setState({ selection: ids });
const type = (name: string, value: string) => {
  const f = screen.getByRole("textbox", { name });
  fireEvent.change(f, { target: { value } });
  fireEvent.blur(f);
};

afterEach(cleanup);
beforeEach(() => {
  localStorage.clear();
  const s = emptyScene("d", "t");
  s.nodes = s.nodes.set("box", node("box", { meta: { "test.id": "b" } })).set("group", node("group", { kind: "group" }))
    .set("pic", node("pic", { kind: "image", meta: { alt: "A lake" }, image: { assetHash: "h", originalName: "a.png" } as NodeLite["image"] }));
  useScene.setState({ gesture: null, sync: null, undoStack: [], redoStack: [] });
  useScene.getState().setScene(s);
});

it("writes the address, completed, as one undoable change and keeps the other properties", () => {
  select("box");
  render(<LinkControls />);
  fireEvent.click(screen.getByRole("button", { name: "Web link" })); // closed while there is nothing in it
  type("Web address", "x.com");
  expect(meta("box")).toEqual({ "test.id": "b", "link.url": "https://x.com" });
  expect(useScene.getState().undoStack).toHaveLength(1);
  type("Web address", "");
  expect(meta("box")).toEqual({ "test.id": "b" });
});

it("refuses what is not an address, and says so", () => {
  select("box");
  render(<LinkControls />);
  fireEvent.click(screen.getByRole("button", { name: "Web link" }));
  type("Web address", "javascript:alert(1)");
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(meta("box")).toEqual({ "test.id": "b" });
  type("Web address", "me@x.com");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(meta("box")["link.url"]).toBe("mailto:me@x.com");
});

it("a picture has its alternative text too, in sight when there is one", () => {
  select("pic");
  render(<LinkControls />);
  expect((screen.getByRole("textbox", { name: "Alternative text" }) as HTMLTextAreaElement).value).toBe("A lake");
  type("Alternative text", "A lake at dawn");
  expect(meta("pic").alt).toBe("A lake at dawn");
});

it("is not there for a group or for several layers", () => {
  for (const ids of [["group"], ["box", "pic"], []]) {
    select(...ids);
    const { container } = render(<LinkControls />);
    expect(container.innerHTML).toBe("");
    cleanup();
  }
});
