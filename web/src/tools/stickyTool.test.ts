import { create } from "@bufbuild/protobuf";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NodeSchema, type Op, type RenderBoardResponse } from "@/gen/opendesigner/v1/opendesigner_pb";
import type { BoardClient } from "@/board/board";
import { pickedNoteColor } from "@/board/noteColor";
import { useScene } from "@/store/store";
import { emptyScene } from "@/store/types";
import { createStickyTool } from "@/tools/stickyTool";
import type { ToolContext } from "@/tools/types";

const note = () => ({
  width: 160, height: 160,
  nodes: [
    create(NodeSchema, { id: "root", name: "Sticky note", width: 160, height: 160, visible: true, opacity: 1, shape: { case: "group", value: {} } }),
    create(NodeSchema, { id: "txt", parentId: "root", name: "Sticky text", width: 136, height: 136, visible: true, opacity: 1, shape: { case: "text", value: { content: "Note" } } }),
  ],
}) as unknown as RenderBoardResponse;

describe("sticky tool", () => {
  beforeEach(() => {
    useScene.setState({ editingNodeId: null });
    const st = useScene.getState();
    st.setSync({ submit: (op: Op) => { useScene.getState().applyPending(op); useScene.getState().apply(op); } });
    st.setScene({ ...emptyScene("d", "Doc"), pages: [{ id: "p1", name: "One" }] });
  });

  it("drops a note, opens its text with the placeholder selected and puts itself down", async () => {
    const client = { renderBoard: vi.fn(async () => note()) } as unknown as BoardClient;
    const toolDone = vi.fn();
    createStickyTool(client).onPointerUp!({} as PointerEvent, { toWorld: () => ({ x: 100, y: 100 }), toolDone } as unknown as ToolContext);
    expect(toolDone).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(useScene.getState().editingNodeId).toBe("txt"));
    expect(useScene.getState().editingWhole).toBe(true);
    expect(useScene.getState().selection).toEqual(["txt"]);
    useScene.getState().endTextEditing();
    expect(useScene.getState().selection).toEqual(["root"]);
  });

  it("makes the next note in the colour picked last", () => {
    const renderBoard = vi.fn(async () => note());
    const drop = () => createStickyTool({ renderBoard } as unknown as BoardClient).onPointerUp!({} as PointerEvent, { toWorld: () => ({ x: 0, y: 0 }) } as unknown as ToolContext);
    drop();
    expect(renderBoard).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "sticky", color: "yellow" }));
    pickedNoteColor("pink");
    drop();
    expect(renderBoard).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "sticky", color: "pink" }));
    pickedNoteColor("yellow");
  });

  it("a note left empty keeps the place where it is written", async () => {
    const res = note();
    (res.nodes[1].shape.value as { content: string }).content = "";
    createStickyTool({ renderBoard: async () => res } as BoardClient).onPointerUp!({} as PointerEvent, { toWorld: () => ({ x: 100, y: 100 }) } as unknown as ToolContext);
    await vi.waitFor(() => expect(useScene.getState().editingNodeId).toBe("txt"));
    useScene.getState().endTextEditing();
    expect(useScene.getState().scene!.nodes.has("txt")).toBe(true);
  });
});
