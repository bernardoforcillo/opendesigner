import { describe, expect, it } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useScene } from "@/store/store";
import { emptyScene } from "@/store/types";
import { readTable } from "@/tools/tableOps";
import { InsertTableDialog } from "@/ui/InsertTableDialog";

describe("InsertTableDialog", () => {
  it("inserts the table in one undo and opens its first cell for typing", async () => {
    useScene.setState({ gesture: null, undoStack: [], redoStack: [], pending: [], sync: null, editingNodeId: null });
    useScene.getState().setScene(emptyScene("d", "d"));
    render(<InsertTableDialog isOpen onOpenChange={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Insert" }));
    const tableId = useScene.getState().selection[0]!;
    const table = readTable(useScene.getState().scene!, tableId)!;
    expect([table.rows.length, table.cols.length]).toEqual([4, 3]);
    expect(useScene.getState().undoStack).toHaveLength(1);
    const first = table.cells.get("0,0")!.text!.id;
    await waitFor(() => expect(useScene.getState().editingNodeId).toBe(first));
    expect(useScene.getState().selection).toEqual([first]);
  });

  it("is filled and confirmed from the keyboard: type over the rows, Tab, Enter", async () => {
    useScene.setState({ gesture: null, undoStack: [], redoStack: [], pending: [], sync: null, editingNodeId: null });
    useScene.getState().setScene(emptyScene("d", "d"));
    cleanup();
    render(<InsertTableDialog isOpen onOpenChange={() => {}} />);
    expect(screen.getByRole("textbox", { name: "Rows" })).toHaveFocus();
    await userEvent.keyboard("6{Tab}2{Enter}");
    const table = readTable(useScene.getState().scene!, useScene.getState().selection[0]!)!;
    expect([table.rows.length, table.cols.length]).toEqual([6, 2]);
    expect(useScene.getState().undoStack).toHaveLength(1);
  });

  it("fits between the margins of a page, on the page and not on the fold of a spread", async () => {
    useScene.setState({ gesture: null, undoStack: [], redoStack: [], pending: [], sync: null, editingNodeId: null });
    const scene = emptyScene("d", "d");
    // The view (800 x 600 here) is centred on the page's left edge, as when it is the right-hand one of two.
    useScene.getState().setScene({ ...scene, pages: [{ id: "page1", name: "One", width: 432, height: 648, marginLeft: 54, marginRight: 54, marginTop: 54, marginBottom: 54 }] });
    useScene.setState({ currentPageId: "page1", camera: { x: -400, y: 0, zoom: 1 } });
    cleanup();
    render(<InsertTableDialog isOpen onOpenChange={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Insert" }));
    const table = readTable(useScene.getState().scene!, useScene.getState().selection[0]!)!;
    expect(table.x).toBe(54);
    expect(table.cols).toEqual([108, 108, 108]);
    useScene.setState({ camera: { x: 0, y: 0, zoom: 1 } });
  });
});
