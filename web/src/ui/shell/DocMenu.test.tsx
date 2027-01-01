import { useAccess } from "@/rpc/access";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const renameDocument = vi.fn(async (_r: { docId: string; name: string }) => ({}));
const navigate = vi.fn();
vi.mock("@/home/nav", () => ({ useAppNavigate: () => navigate }));
vi.mock("@/rpc/client", () => ({ docClient: { renameDocument: (r: { docId: string; name: string }) => renameDocument(r), listDocuments: async () => ({ docs: [] }) } }));

import { DocMenu, renameOpenDocument } from "@/ui/shell/DocMenu";
import { DocName, useDocNameEditing } from "@/ui/shell/DocName";
import { useScene } from "@/store/store";
import { useActionsPalette } from "@/store/actions";
import { emptyScene } from "@/store/types";
import { useTheme } from "@/ui/shell/theme";

describe("DocMenu", () => {
  beforeEach(() => {
    renameDocument.mockClear();
    useScene.getState().setScene(emptyScene("doc-1", "Project"));
  });
  afterEach(() => { cleanup(); navigate.mockClear(); useDocNameEditing.getState().setEditing(false); });

  it("has Home, New document and Rename document", async () => {
    render(<DocMenu onNewDocument={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Document menu" }));
    for (const n of ["Home", "New document", "Rename document"]) {
      expect(await screen.findByRole("menuitem", { name: n })).toBeInTheDocument();
    }
  });

  it("opens the command palette, which otherwise only a keyboard could", async () => {
    render(<DocMenu onNewDocument={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Document menu" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /^Search, or describe what you want/ }));
    expect(useActionsPalette.getState().open).toBe(true);
    useActionsPalette.getState().setOpen(false);
  });

  it("scrolls when it is taller than the window: the menu has dozens of entries and a short screen showed only the first", async () => {
    render(<DocMenu onNewDocument={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Document menu" }));
    expect(screen.getByRole("menu").parentElement?.className).toContain("overflow-y-auto");
  });

  it("is short: what is done to the document, then groups, opened with the keyboard too", async () => {
    render(<DocMenu onNewDocument={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Document menu" }));
    expect((await screen.findAllByRole("menuitem")).length).toBeLessThanOrEqual(15);
    act(() => screen.getByRole("menuitem", { name: "Preferences" }).focus());
    await userEvent.keyboard("{ArrowRight}");
    await userEvent.click(await screen.findByRole("menuitem", { name: "Theme: Dark" }));
    expect(useTheme.getState().choice).toBe("dark");
    useTheme.getState().set("system");
  });

  it("'Home' goes back to Home (navigates to /)", async () => {
    render(<DocMenu onNewDocument={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Document menu" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Home" }));
    expect(navigate).toHaveBeenCalledWith("/");
  });

  it("runs an entry asked for from elsewhere (the command palette) as a click would, once", async () => {
    const { useMenuCommand } = await import("@/store/dialogs");
    render(<DocMenu onNewDocument={() => {}} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => { useMenuCommand.getState().ask("table"); });
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(useMenuCommand.getState().id).toBeNull();
  });

  it("opens the libraries, which no entry led to for months", async () => {
    render(<DocMenu onNewDocument={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Document menu" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Styles and colours" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Libraries…" }));
    expect(await screen.findByRole("dialog", { name: "Libraries" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("'New document' calls the editor's handler", async () => {
    const onNew = vi.fn();
    render(<DocMenu onNewDocument={onNew} />);
    await userEvent.click(screen.getByRole("button", { name: "Document menu" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "New document" }));
    expect(onNew).toHaveBeenCalledTimes(1);
  });

  it("'Rename document' in the menu opens the name field", async () => {
    render(<><DocMenu onNewDocument={() => {}} /><DocName /></>);
    await userEvent.click(screen.getByRole("button", { name: "Document menu" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Rename document" }));
    expect(await screen.findByRole("textbox", { name: "Document name" })).toBeInTheDocument();
  });

  it("someone who cannot edit reads the name and is not offered a rename, in the bar or in the menu", async () => {
    useAccess.setState({ role: "view" });
    try {
      render(<><DocMenu onNewDocument={() => {}} /><DocName /></>);
      expect(screen.queryByRole("button", { name: /^Rename document: ./ })).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Document menu" }));
      expect(await screen.findByRole("menuitem", { name: "Home" })).toBeInTheDocument();
      expect(screen.queryByRole("menuitem", { name: "Rename document" })).not.toBeInTheDocument();
      // Nor anything else that changes the document, nor a group that would open on nothing; what a viewer can use stays.
      for (const name of ["Insert", "Import", "Styles and colours", "Document type", /Versions/]) expect(screen.queryByRole("menuitem", { name })).not.toBeInTheDocument();
      for (const name of [/Share/, /Find and change/, "Preferences", "Language"]) expect(screen.getByRole("menuitem", { name })).toBeInTheDocument();
      await userEvent.click(screen.getByRole("menuitem", { name: "Export" }));
      // No "…": it downloads at once, the print entry is the one that opens a window.
      expect(await screen.findByRole("menuitem", { name: "Export all pages as PDF" })).toBeInTheDocument();
    } finally {
      useAccess.setState({ role: null });
    }
  });

  it("renames in place from the name in the TopBar: Enter confirms, the server and the store have the new name", async () => {
    render(<DocName />);
    await userEvent.click(screen.getByRole("button", { name: /^Rename document: ./ }));
    const input = await screen.findByRole("textbox", { name: "Document name" });
    await userEvent.clear(input);
    await userEvent.type(input, "Other name{Enter}");
    await waitFor(() => expect(renameDocument).toHaveBeenCalledWith({ docId: "doc-1", name: "Other name" }));
    await waitFor(() => expect(useScene.getState().scene?.name).toBe("Other name"));
    expect(useScene.getState().confirmed?.name ?? "Other name").toBe("Other name");
  });

  it("Esc cancels, without calling the server", async () => {
    render(<DocName />);
    await userEvent.click(screen.getByRole("button", { name: /^Rename document: ./ }));
    const input = await screen.findByRole("textbox", { name: "Document name" });
    await userEvent.type(input, "zzz{Escape}");
    expect(renameDocument).not.toHaveBeenCalled();
    expect(useScene.getState().scene?.name).toBe("Project");
  });

  it("an empty or unchanged name is not a rename", async () => {
    render(<DocName />);
    await userEvent.click(screen.getByRole("button", { name: /^Rename document: ./ }));
    const input = await screen.findByRole("textbox", { name: "Document name" });
    await userEvent.clear(input);
    await userEvent.type(input, "   {Enter}");
    expect(renameDocument).not.toHaveBeenCalled();
  });

  it("if the server refuses, the field stays open with the error", async () => {
    renameDocument.mockRejectedValueOnce(new Error("name too long"));
    render(<DocName />);
    await userEvent.click(screen.getByRole("button", { name: /^Rename document: ./ }));
    const input = await screen.findByRole("textbox", { name: "Document name" });
    await userEvent.clear(input);
    await userEvent.type(input, "New{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("name too long");
    expect(useScene.getState().scene?.name).toBe("Project");
  });
});

describe("renameOpenDocument", () => {
  it("without an open document it does nothing", async () => {
    useScene.getState().setScene(null);
    renameDocument.mockClear();
    await renameOpenDocument("x");
    expect(renameDocument).not.toHaveBeenCalled();
  });
});
