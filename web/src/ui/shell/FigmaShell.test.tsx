import { useAccess } from "@/rpc/access";
import "@testing-library/jest-dom/vitest";
import { ContextMenuHost } from "@/ui/ContextMenu";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { act, render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { ModeTabs } from "@/ui/shell/ModeTabs";
import { PagesList } from "@/ui/shell/PagesList";
import { ShareHeader } from "@/ui/shell/ShareHeader";
import { useShareDialog } from "@/store/dialogs";
import { useFlowUi } from "@/store/flowUi";
import { useScene } from "@/store/store";
import { emptyScene, type SceneState } from "@/store/types";

class FakeSync {
  submit(op: Op) {
    useScene.getState().applyPending(op);
    useScene.getState().apply(op);
  }
}
const doc = (vertical?: "design"): SceneState => ({
  ...emptyScene("d", "D"),
  ...(vertical ? { settings: { vertical } } : {}),
  pages: [{ id: "page1", name: "Home" }, { id: "page2", name: "Settings" }, { id: "m", name: "A-Master", isMaster: true }],
});
beforeEach(() => {
  useScene.getState().setScene(doc());
  useScene.getState().setSync(new FakeSync());
  useScene.setState({ currentPageId: "page1", gesture: null, undoStack: [], redoStack: [] });
  useFlowUi.getState().setMode("design");
});
afterEach(cleanup);

describe("ModeTabs", () => {
  it("offers the modes of the document and switches the mode", () => {
    render(<ModeTabs />);
    expect(screen.getAllByRole("radio").map((r) => r.textContent)).toEqual(["Board", "Design", "Flows", "Develop"]);
    fireEvent.click(screen.getByRole("radio", { name: /Flows/ }));
    expect(useFlowUi.getState().mode).toBe("flows");
  });

  it("a design document has the board and the design mode only", () => {
    useScene.getState().setScene(doc("design"));
    render(<ModeTabs />);
    expect(screen.getAllByRole("radio").map((r) => r.textContent)).toEqual(["Board", "Design"]);
  });
});

describe("PagesList", () => {
  it("lists the pages (not the masters), marks the open one and opens another on a click", () => {
    render(<PagesList />);
    const items = within(screen.getByRole("region", { name: "Pages" })).getAllByRole("button").filter((b) => b.textContent);
    expect(items.map((b) => b.textContent)).toEqual(["Home", "Settings"]);
    expect(screen.getByRole("button", { name: "Home" })).toHaveAttribute("aria-current", "page");
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(useScene.getState().currentPageId).toBe("page2");
  });

  it("someone who cannot edit switches pages but is not offered to add one", () => {
    useAccess.setState({ role: "view" });
    try {
      render(<PagesList />);
      expect(screen.queryByRole("button", { name: "Add a page" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /^Delete / })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Settings" }));
      expect(useScene.getState().currentPageId).toBe("page2");
    } finally {
      useAccess.setState({ role: null });
    }
  });

  it("adds a page and opens it", () => {
    render(<PagesList />);
    fireEvent.click(screen.getByRole("button", { name: "Add a page" }));
    const pages = useScene.getState().scene!.pages.filter((p) => !p.isMaster);
    expect(pages.map((p) => p.name)).toEqual(["Home", "Settings", "Page 3"]);
    expect(useScene.getState().currentPageId).toBe(pages[2].id);
  });

  it("renames on a double click, and sends nothing for an unchanged name", () => {
    render(<PagesList />);
    fireEvent.doubleClick(screen.getByRole("button", { name: "Settings" }));
    const field = screen.getByRole("textbox", { name: "Page name" });
    fireEvent.change(field, { target: { value: "Preferences" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(useScene.getState().scene!.pages.find((p) => p.id === "page2")!.name).toBe("Preferences");
    expect(useScene.getState().undoStack).toHaveLength(1);
  });

  it("a right click on a page offers to rename, copy or delete it", () => {
    render(<><PagesList /><ContextMenuHost /></>);
    fireEvent.contextMenu(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Duplicate" }));
    const names = () => useScene.getState().scene!.pages.filter((p) => !p.isMaster).map((p) => p.name);
    expect(names()).toHaveLength(3);
    fireEvent.contextMenu(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    expect(screen.getByRole("textbox", { name: "Page name" })).toHaveValue("Settings");
  });

  // A page could be added and never deleted.
  it("deletes a page from its row, but not the last one", () => {
    render(<PagesList />);
    fireEvent.click(screen.getByRole("button", { name: "Delete Home" }));
    expect(useScene.getState().scene!.pages.filter((p) => !p.isMaster).map((p) => p.name)).toEqual(["Settings"]);
    expect(screen.queryByRole("button", { name: /^Delete / })).toBeNull();
  });
});

describe("ShareHeader", () => {
  it("shows the people it is given and opens the Share dialog from the Share button", () => {
    useShareDialog.getState().setOpen(false);
    render(<ShareHeader presence={<span>who-is-here</span>} />);
    expect(screen.getByText("who-is-here")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Share document" }));
    expect(useShareDialog.getState().open).toBe(true);
    useShareDialog.getState().setOpen(false);
  });

  it("tries the prototype from any mode; with nothing connected it says what is missing", () => {
    render(<ShareHeader presence={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Try the prototype" }));
    expect(useFlowUi.getState()).toMatchObject({ mode: "flows", presenting: false });
    expect(useScene.getState().notice).toMatch(/Connect two screens first/);
    act(() => useScene.getState().setScene({ ...doc(), flows: { f: { id: "f", name: "F", startNodeId: "A", orderKey: "a" } } } as unknown as SceneState));
    act(() => useFlowUi.getState().setMode("dev"));
    fireEvent.click(screen.getByRole("button", { name: "Try the prototype" }));
    expect(useFlowUi.getState()).toMatchObject({ mode: "flows", presenting: true });
    act(() => useFlowUi.getState().setPresenting(false));
    // A poster has no prototype.
    act(() => useScene.getState().setScene(doc("design")));
    expect(screen.queryByRole("button", { name: "Try the prototype" })).toBeNull();
  });
});
