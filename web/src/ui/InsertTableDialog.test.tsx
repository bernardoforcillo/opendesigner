import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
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
});
