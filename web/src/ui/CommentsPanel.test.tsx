import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useScene } from "@/store/store";
import { useAccess } from "@/rpc/access";
import { useCommentsUi } from "@/store/commentsUi";
import { nodesOf } from "@/store/nodeMap";
import { emptyScene } from "@/store/types";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { CommentsPanel } from "@/ui/CommentsPanel";
import { createCommentTool, withCommentPins } from "@/tools/commentTool";
import type { ToolContext } from "@/tools/types";

const sync = {
  submit(op: Op) {
    useScene.getState().applyPending(op);
    useScene.getState().apply(op);
  },
};

beforeEach(() => {
  useScene.setState({ camera: { x: 0, y: 0, zoom: 1 }, selection: [], gesture: null, sync: null });
  useScene.getState().setScene({
    ...emptyScene("d", "t"),
    nodes: nodesOf({
      f: {
        id: "f", parentId: "page1", orderKey: "a0", name: "Card", visible: true, opacity: 1, x: 100, y: 50, width: 200, height: 100, rotation: 0,
        fills: [{ r: 1, g: 1, b: 1, a: 1 }], strokes: [], kind: "frame", cornerRadius: 0, clipsContent: false,
      },
    }),
  });
  useScene.setState({ sync: sync as never, currentPageId: "page1" });
  useCommentsUi.setState({ draft: null, activeId: null, showResolved: false, unsent: {} });
});
afterEach(cleanup);

describe("CommentsPanel", () => {
  it("the empty panel points to the comment tool only for someone who has it", () => {
    render(<CommentsPanel />);
    expect(screen.getByText(/Pick the comment tool/)).toBeInTheDocument();
    cleanup();
    useAccess.setState({ role: "view" });
    try {
      render(<CommentsPanel />);
      expect(screen.getByText("Nobody has commented on this document yet.")).toBeInTheDocument();
      expect(screen.queryByText(/Pick the comment tool/)).toBeNull();
    } finally {
      useAccess.setState({ role: null });
    }
  });

  it("counts threads and offers the resolved ones only when there are some", () => {
    render(<CommentsPanel />);
    expect(screen.queryByText(/threads/)).toBeNull();
    expect(screen.queryByLabelText("Show resolved")).toBeNull();
    const scene = useScene.getState().scene!;
    const c = { id: "c", parentId: "", nodeId: "f", pageId: "", x: 1, y: 1, author: "", text: "Hi", createdAt: 1, resolved: false };
    act(() => useScene.setState({ scene: { ...scene, comments: { c } } }));
    expect(screen.queryByLabelText("Show resolved")).toBeNull();
    act(() => useScene.setState({ scene: { ...scene, comments: { c: { ...c, resolved: true } } } }));
    expect(screen.getByLabelText("Show resolved")).toBeInTheDocument();
    expect(screen.getByText("No open comments")).toBeInTheDocument();
  });

  it("opening a thread brings its pin into view", () => {
    const canvas = document.createElement("canvas");
    canvas.id = "scene";
    Object.defineProperty(canvas, "clientWidth", { value: 600 });
    Object.defineProperty(canvas, "clientHeight", { value: 400 });
    document.body.append(canvas);
    try {
      const c = { id: "c", parentId: "", nodeId: "f", pageId: "", x: 3000, y: 0, author: "", text: "Far", createdAt: 1, resolved: false };
      useScene.setState({ scene: { ...useScene.getState().scene!, comments: { c } } });
      render(<CommentsPanel />);
      fireEvent.click(screen.getByRole("button", { name: /Far/ }));
      const { x, zoom } = useScene.getState().camera;
      expect(zoom).toBe(1);
      expect(3100 + x).toBeCloseTo(300);
    } finally {
      canvas.remove();
    }
  });

  it("says where the other comments are, and goes there", () => {
    const at = (id: string, pageId: string, resolved = false) => ({ id, parentId: "", nodeId: "", pageId, x: 1, y: 1, author: "", text: id, createdAt: 1, resolved });
    const pages = [{ id: "page1", name: "Cover" }, { id: "page2", name: "Chapter" }, { id: "page3", name: "End" }];
    useScene.setState({ scene: { ...useScene.getState().scene!, pages, comments: { a: at("a", "page2"), b: at("b", "page2"), c: at("c", "page3", true) } } });
    render(<CommentsPanel />);
    expect(screen.getByText("No comments on this page")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /End/ })).toBeNull(); // only a resolved one there
    fireEvent.click(screen.getByRole("button", { name: /Chapter.*2 threads/ }));
    expect(useScene.getState().currentPageId).toBe("page2");
    expect(screen.queryByRole("region", { name: "On other pages" })).toBeNull();
  });

  it("a placed pin asks for its text; sending creates the thread and opens it", () => {
    useCommentsUi.getState().setDraft({ nodeId: "f", pageId: "", x: 10, y: 20 });
    render(<CommentsPanel />);
    fireEvent.change(screen.getByLabelText("New comment"), { target: { value: "Radius is off" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const comments = Object.values(useScene.getState().scene!.comments);
    expect(comments).toHaveLength(1);
    expect(comments[0]).toMatchObject({ nodeId: "f", x: 10, y: 20, text: "Radius is off", resolved: false, parentId: "" });
    expect(useCommentsUi.getState().draft).toBeNull();
    expect(useCommentsUi.getState().activeId).toBe(comments[0].id);
  });

  it("Enter makes a new line and Ctrl+Enter sends; the button names the key that sends", () => {
    useCommentsUi.getState().setDraft({ nodeId: "f", pageId: "", x: 1, y: 2 });
    render(<CommentsPanel />);
    const box = screen.getByLabelText("New comment");
    fireEvent.change(box, { target: { value: "Two words" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(Object.values(useScene.getState().scene!.comments)).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Send" })).toHaveAttribute("aria-keyshortcuts", "Control+Enter");
    expect(screen.getByRole("button", { name: "Send" }).textContent).toContain("Ctrl+↵");
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    expect(Object.values(useScene.getState().scene!.comments)).toHaveLength(1);
  });

  it("a long comment shows its first lines, and all of them once its thread is open", () => {
    act(() => useCommentsUi.getState().setDraft({ nodeId: "", pageId: "page1", x: 0, y: 0 }));
    render(<CommentsPanel />);
    const long = "word ".repeat(300).trim();
    fireEvent.change(screen.getByLabelText("New comment"), { target: { value: long } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    act(() => useCommentsUi.getState().setActive(null));
    expect(screen.getByText(long)).toHaveClass("line-clamp-5");
    fireEvent.click(screen.getByText(long));
    expect(screen.getByText(long)).not.toHaveClass("line-clamp-5");
  });

  it("moving the pin keeps the words and takes the cursor back to them", () => {
    useCommentsUi.getState().setDraft({ nodeId: "", pageId: "page1", x: 0, y: 0 });
    render(<CommentsPanel />);
    const box = screen.getByLabelText("New comment");
    fireEvent.change(box, { target: { value: "Too big" } });
    box.blur();
    act(() => useCommentsUi.getState().setDraft({ nodeId: "", pageId: "page1", x: 50, y: 0 }));
    expect(box).toHaveFocus();
    expect(box).toHaveValue("Too big");
  });

  it("words not sent are there again when the box comes back, and gone once sent", () => {
    const at = { nodeId: "", pageId: "page1", x: 0, y: 0 };
    act(() => useCommentsUi.getState().setDraft(at));
    render(<CommentsPanel />);
    fireEvent.change(screen.getByLabelText("New comment"), { target: { value: "Too big" } });
    fireEvent.keyDown(screen.getByLabelText("New comment"), { key: "Escape" });
    expect(screen.queryByLabelText("New comment")).toBeNull();
    act(() => useCommentsUi.getState().setDraft({ ...at }));
    expect(screen.getByLabelText("New comment")).toHaveValue("Too big");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    act(() => useCommentsUi.getState().setDraft({ ...at }));
    expect(screen.getByLabelText("New comment")).toHaveValue("");
  });

  it("a comment the server never took gives its words back, with its pin", () => {
    const at = { nodeId: "", pageId: "page1", x: 7, y: 8 };
    const ops: Op[] = [];
    useScene.setState({ sync: { submit: (op: Op) => { ops.push(op); useScene.getState().applyPending(op); } } as never });
    useCommentsUi.getState().setDraft(at);
    render(<CommentsPanel />);
    fireEvent.change(screen.getByLabelText("New comment"), { target: { value: "Too big" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(screen.queryByLabelText("New comment")).toBeNull();
    act(() => useScene.getState().rejectPending(ops[0].opId, "Failed to fetch"));
    expect(screen.getByLabelText("New comment")).toHaveValue("Too big");
    expect(useCommentsUi.getState().draft).toEqual(at);

    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    act(() => useScene.getState().apply(ops[1]));
    expect(useCommentsUi.getState().unsent).toEqual({});
    expect(screen.queryByLabelText("New comment")).toBeNull();
  });

  it("an empty text is not sent", () => {
    useCommentsUi.getState().setDraft({ nodeId: "", pageId: "page1", x: 0, y: 0 });
    render(<CommentsPanel />);
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("a view link reads an open thread without reply, resolve or delete", () => {
    useCommentsUi.getState().setDraft({ nodeId: "", pageId: "page1", x: 5, y: 5 });
    const { rerender } = render(<CommentsPanel />);
    fireEvent.change(screen.getByLabelText("New comment"), { target: { value: "First" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    rerender(<CommentsPanel />);
    expect(screen.getByLabelText(/Reply to/)).toBeInTheDocument();
    act(() => useAccess.setState({ role: "view" }));
    try {
      expect(screen.getByText("First")).toBeInTheDocument();
      expect(screen.queryByLabelText(/Reply to/)).toBeNull();
      expect(screen.queryByRole("button", { name: "Resolve" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Delete thread" })).toBeNull();
    } finally {
      act(() => useAccess.setState({ role: null }));
    }
  });

  it("reply, resolve (hides the thread), show resolved, reopen and delete", () => {
    useCommentsUi.getState().setDraft({ nodeId: "", pageId: "page1", x: 5, y: 5 });
    const { rerender } = render(<CommentsPanel />);
    fireEvent.change(screen.getByLabelText("New comment"), { target: { value: "First" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    rerender(<CommentsPanel />);
    fireEvent.change(screen.getByLabelText(/Reply to/), { target: { value: "Answer" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(Object.values(useScene.getState().scene!.comments)).toHaveLength(2);
    expect(screen.getByText("Answer")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Resolve" }));
    expect(Object.values(useScene.getState().scene!.comments).filter((c) => c.resolved)).toHaveLength(1);
    useCommentsUi.getState().setActive(null);
    rerender(<CommentsPanel />);
    expect(screen.queryByText("First")).toBeNull();
    fireEvent.click(screen.getByLabelText("Show resolved"));
    expect(screen.getByText("First")).toBeInTheDocument();

    fireEvent.click(screen.getByText("First"));
    fireEvent.click(screen.getByRole("button", { name: "Reopen" }));
    expect(Object.values(useScene.getState().scene!.comments).some((c) => c.resolved)).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Delete thread" }));
    expect(Object.keys(useScene.getState().scene!.comments)).toHaveLength(0);
  });
});

describe("a pin with the Select tool", () => {
  const ctx = { getScene: () => useScene.getState().scene, getCamera: () => ({ x: 0, y: 0, zoom: 1 }), toWorld: (e: PointerEvent) => ({ x: e.clientX, y: e.clientY }) } as unknown as ToolContext;
  const at = (x: number, y: number) => ({ clientX: x, clientY: y }) as PointerEvent;

  it("a click opens its thread; a drag, and a click elsewhere, go to the tool below", () => {
    useCommentsUi.getState().setDraft({ nodeId: "", pageId: "page1", x: 900, y: 900 });
    render(<CommentsPanel />);
    fireEvent.change(screen.getByLabelText("New comment"), { target: { value: "Here" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const [id] = Object.keys(useScene.getState().scene!.comments);
    act(() => useCommentsUi.getState().setActive(null));
    const base = { id: "select" as const, cursor: "default", onPointerDown: vi.fn(), onPointerMove: vi.fn(), onPointerUp: vi.fn() };
    const tool = withCommentPins(base);

    act(() => { tool.onPointerDown!(at(900, 890), ctx); tool.onPointerMove!(at(901, 890), ctx); tool.onPointerUp!(at(901, 890), ctx); });
    expect(useCommentsUi.getState().activeId).toBe(id);
    expect(base.onPointerDown).not.toHaveBeenCalled();
    expect(base.onPointerUp).not.toHaveBeenCalled();

    act(() => useCommentsUi.getState().setActive(null));
    const down = at(900, 890);
    tool.onPointerDown!(down, ctx); tool.onPointerMove!(at(930, 890), ctx); tool.onPointerUp!(at(930, 890), ctx);
    expect(base.onPointerDown).toHaveBeenCalledWith(down, ctx);
    expect(base.onPointerUp).toHaveBeenCalledTimes(1);
    expect(useCommentsUi.getState().activeId).toBeNull();

    tool.onPointerDown!(at(10, 10), ctx);
    expect(base.onPointerDown).toHaveBeenCalledTimes(2);
  });
});

describe("comment tool", () => {
  const ctx = (): ToolContext => ({
    getScene: () => useScene.getState().scene,
    getCamera: () => ({ x: 0, y: 0, zoom: 1 }),
    toWorld: (e: PointerEvent) => ({ x: e.clientX, y: e.clientY }),
  } as unknown as ToolContext);
  const click = (x: number, y: number) => ({ clientX: x, clientY: y }) as PointerEvent;

  it("a click on a node starts a draft attached to it, in the node's own coordinates", () => {
    createCommentTool().onPointerDown!(click(150, 80), ctx());
    expect(useCommentsUi.getState().draft).toEqual({ nodeId: "f", pageId: "", x: 50, y: 30 });
    expect(useCommentsUi.getState().revealRequested).toBeGreaterThan(0);
  });

  it("a click on empty canvas starts a free draft on the page; Escape drops it", () => {
    const tool = createCommentTool();
    tool.onPointerDown!(click(900, 900), ctx());
    expect(useCommentsUi.getState().draft).toEqual({ nodeId: "", pageId: "page1", x: 900, y: 900 });
    tool.onKeyDown!({ key: "Escape" } as KeyboardEvent, ctx());
    expect(useCommentsUi.getState().draft).toBeNull();
  });

  it("a click on an existing pin opens its thread instead of starting a new one", () => {
    useScene.getState().apply({
      kind: { case: "setComment", value: { comment: { id: "c1", parentId: "", nodeId: "", pageId: "page1", x: 500, y: 500, author: "A", text: "hi", createdAt: 1n, resolved: false } } },
    } as unknown as Op);
    createCommentTool().onPointerDown!(click(500, 490), ctx());
    expect(useCommentsUi.getState().activeId).toBe("c1");
    expect(useCommentsUi.getState().draft).toBeNull();
  });
});
