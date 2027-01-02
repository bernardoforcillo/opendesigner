import { useAccess } from "@/rpc/access";
import "@testing-library/jest-dom/vitest";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { act, render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { PageThumb, PagesPanel } from "@/ui/PagesPanel";
import { ContextMenuHost } from "@/ui/ContextMenu";
import { usePageSetupDialog } from "@/store/dialogs";
import { useScene } from "@/store/store";
import { emptyScene, type SceneState } from "@/store/types";

class FakeSync {
  submit(op: Op) {
    useScene.getState().applyPending(op);
    useScene.getState().apply(op);
  }
}

function install(scene: SceneState) {
  useScene.getState().setScene(scene);
  useScene.getState().setSync(new FakeSync());
  useScene.setState({ currentPageId: scene.pages[0].id, gesture: null, undoStack: [], redoStack: [] });
}
const sheet = { width: 400, height: 600 };
const book = (): SceneState => ({
  ...emptyScene("d", "Book"),
  settings: { vertical: "publishing" },
  pages: [
    { id: "page1", name: "Cover", ...sheet },
    { id: "m1", name: "A-Master", isMaster: true, ...sheet },
    { id: "p2", name: "Chapter", masterId: "m1", ...sheet, marginLeft: 40 },
    { id: "p3", name: "Next", masterId: "m1", ...sheet },
  ],
});
afterEach(cleanup);

describe("PagesPanel", () => {
  beforeEach(() => install(book()));

  it("asks for a master of the left pages only where there is a choice", () => {
    const show = (pages: SceneState["pages"]) => {
      install({ ...book(), settings: { vertical: "publishing", facingPages: true }, pages });
      render(<PagesPanel />);
      const shown = screen.queryByRole("combobox", { name: "Master for left-hand pages" }) !== null;
      cleanup();
      return shown;
    };
    const m1 = { id: "m1", name: "A", isMaster: true, ...sheet }, m2 = { id: "m2", name: "B", isMaster: true, ...sheet };
    const p = { id: "p", name: "Page", ...sheet };
    expect(show([p, m1, m2])).toBe(false);
    expect(show([{ ...p, masterId: "m1" }, m1])).toBe(false);
    expect(show([{ ...p, masterId: "m1" }, m1, m2])).toBe(true);
    expect(show([{ ...p, leftMasterId: "m1" }, m1])).toBe(true); // in use: always there
  });

  it("lists the pages numbered without counting masters, and the masters apart", () => {
    render(<PagesPanel />);
    const pages = within(screen.getByRole("list", { name: "Pages" })).getAllByRole("button");
    expect(pages.map((b) => b.textContent)).toEqual(["1Cover", "2ChapterA", "3NextA"]);
    expect(pages.map((b) => b.getAttribute("aria-label"))).toEqual(["Open Cover. Page: 1", "Open Chapter. Page: 2. Master: A-Master", "Open Next. Page: 3. Master: A-Master"]);
    expect(within(screen.getByRole("list", { name: "Masters" })).getAllByRole("button").map((b) => b.textContent)).toEqual(["AA-Master"]);
  });

  it("marks the page on screen and opens another on a click", () => {
    render(<PagesPanel />);
    expect(screen.getByRole("button", { name: /^Open Cover\b/ })).toHaveAttribute("aria-current", "page");
    fireEvent.click(screen.getByRole("button", { name: /^Open Chapter\b/ }));
    expect(useScene.getState().currentPageId).toBe("p2");
    expect(screen.getByRole("button", { name: /^Open Chapter\b/ })).toHaveAttribute("aria-current", "page");
    fireEvent.click(screen.getByRole("button", { name: "Open A-Master" }));
    expect(useScene.getState().currentPageId).toBe("m1");
  });

  it("keeps the page on screen in view", () => {
    const seen: string[] = [];
    const was = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) { seen.push(this.textContent ?? ""); };
    try {
      useScene.setState({ currentPageId: "p2" });
      render(<PagesPanel />);
      act(() => useScene.getState().setCurrentPage("p3"));
      expect(seen).toEqual(["2ChapterA", "3NextA"]);
    } finally { Element.prototype.scrollIntoView = was; }
  });

  it("adds a page like the one on screen (same sheet and master) and opens it", () => {
    useScene.setState({ currentPageId: "p2" });
    render(<PagesPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Page" }));
    const pages = useScene.getState().scene!.pages;
    const added = pages[pages.findIndex((p) => p.id === "p2") + 1];
    // Its place says its number; the name it was given says another.
    expect(document.querySelector('button[aria-current="page"]')).toHaveTextContent(/^3A$/);
    expect(added).toMatchObject({ name: "Page 4", masterId: "m1", width: 400, height: 600, marginLeft: 40 });
    expect(useScene.getState().currentPageId).toBe(added.id);
    useScene.getState().undo();
    expect(useScene.getState().scene!.pages).toHaveLength(4);
  });

  it("adds a master named by letter and opens page setup", () => {
    render(<PagesPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Master" }));
    const added = useScene.getState().scene!.pages.at(-1)!;
    expect(added).toMatchObject({ name: "B-Master", isMaster: true, width: 400 });
    // The window is one for the whole editor, mounted by the document menu: it outlives this panel.
    fireEvent.click(screen.getByRole("button", { name: "Setup…" }));
    expect(usePageSetupDialog.getState().open).toBe(true);
    act(() => usePageSetupDialog.getState().setOpen(false));
  });

  it("renders a thumbnail with the master's content on the pages that apply it", () => {
    const s = book();
    s.nodes = s.nodes.set("band", { id: "band", parentId: "m1", orderKey: "a0", name: "band", visible: true, opacity: 1, x: 0, y: 0, width: 400, height: 20, rotation: 0, fills: [{ r: 1, g: 0, b: 0, a: 1 }], strokes: [], kind: "rect", cornerRadius: 0, clipsContent: false });
    install(s);
    const { container } = render(<PagesPanel />);
    // The master's own thumbnail and each page that applies it show the red band; the cover does not.
    const red = (btn: string) => screen.getByRole("button", { name: btn }).querySelectorAll('rect[fill="rgb(255 0 0)"]').length;
    expect(red("Open A-Master")).toBe(1);
    expect(red("Open Chapter. Page: 2. Master: A-Master")).toBe(1);
    expect(red("Open Cover. Page: 1")).toBe(0);
    expect(container.querySelectorAll('svg[viewBox="0 0 400 600"]').length).toBe(4);
  });

  it("renders nothing without a document", () => {
    useScene.getState().setScene(null);
    const { container } = render(<PagesPanel />);
    expect(container).toBeEmptyDOMElement();
  });

  it("duplicates the page on screen right after it and opens the copy", () => {
    render(<PagesPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Duplicate" }));
    const pages = useScene.getState().scene!.pages;
    expect(pages.map((p) => p.name)).toEqual(["Cover", "Cover copy", "A-Master", "Chapter", "Next"]);
    expect(useScene.getState().currentPageId).toBe(pages[1].id);
  });

  it("moves the page on screen later and earlier", () => {
    render(<PagesPanel />);
    expect(screen.getByRole("button", { name: "Move page earlier" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Move page later" }));
    expect(useScene.getState().scene!.pages.map((p) => p.id)).toEqual(["m1", "p2", "page1", "p3"]);
    fireEvent.click(screen.getByRole("button", { name: "Move page earlier" }));
    expect(useScene.getState().scene!.pages.filter((p) => !p.isMaster).map((p) => p.id)).toEqual(["page1", "p2", "p3"]);
  });

  // None of these was in the panel: a master could be made, and never applied, renamed or deleted.
  it("a right click works on that page, not on the one on screen", () => {
    render(<><PagesPanel /><ContextMenuHost /></>);
    const order = () => useScene.getState().scene!.pages.filter((p) => !p.isMaster).map((p) => p.id);
    const before = order();
    const open = useScene.getState().currentPageId;
    fireEvent.contextMenu(within(screen.getByRole("list", { name: "Pages" })).getAllByRole("button")[1]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Move page earlier" }));
    expect(order()).toEqual([before[1], before[0], ...before.slice(2)]);
    expect(useScene.getState().currentPageId).toBe(open);
  });

  it("deletes the page on screen, applies a master and renames with a double click", () => {
    render(<PagesPanel />);
    fireEvent.change(screen.getByRole("combobox", { name: "Master for this page" }), { target: { value: "m1" } });
    expect(useScene.getState().scene!.pages[0].masterId).toBe("m1");
    fireEvent.doubleClick(screen.getByRole("button", { name: /^Open Cover/ }));
    const name = screen.getByRole("textbox", { name: "Page name" });
    fireEvent.change(name, { target: { value: "Front" } });
    fireEvent.keyDown(name, { key: "Enter" });
    expect(useScene.getState().scene!.pages[0].name).toBe("Front");
    fireEvent.click(screen.getByRole("button", { name: "Delete page" }));
    expect(useScene.getState().scene!.pages.map((p) => p.id)).toEqual(["m1", "p2", "p3"]);
    expect(useScene.getState().currentPageId).toBe("p2");
  });

  it("says how to write the page number while a master is open, and only then", () => {
    render(<PagesPanel />);
    expect(screen.queryByText(/<#>/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open A-Master" }));
    expect(screen.getByText(/use <#> for the page number and <h1> for the title of the chapter/)).toBeInTheDocument();
  });

  it("lays the pages out as spreads with facing pages, numbered by section", () => {
    cleanup();
    install({ ...book(), settings: { vertical: "publishing", facingPages: true } });
    render(<PagesPanel />);
    const spreads = screen.getAllByRole("listitem").filter((li) => li.getAttribute("aria-label")?.startsWith("Spread"));
    expect(spreads.map((li) => li.getAttribute("aria-label"))).toEqual(["Spread 1", "Spread 2–3"]);
  });
});

describe("PagesPanel for someone who cannot edit", () => {
  beforeEach(() => install(book()));
  afterEach(() => useAccess.setState({ role: null }));

  it("lists the pages without the controls that add, set up, duplicate or move them", () => {
    useAccess.setState({ role: "view" });
    render(<PagesPanel />);
    expect(screen.getAllByRole("button", { name: /^Open / }).length).toBeGreaterThan(0);
    for (const name of ["Page", "Master", "Setup…", "Duplicate", "Move page later", "Delete page"]) expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
  });
});

describe("PageThumb", () => {
  it("shows where a picture and a table stand", () => {
    const at = (id: string, kind: "image" | "group") => ({ ...frame(""), id, kind, text: undefined, fills: [], x: 60, y: 70, width: 200, height: 90 });
    const { container } = render(<PageThumb page={{ id: "p", name: "1", width: 500, height: 820 }} nodes={[at("i", "image"), at("g", "group")]} />);
    expect(container.querySelectorAll('rect[x="60"][width="200"]:not([fill="none"])')).toHaveLength(2);
  });

  const frame = (content: string) => ({
    id: "t", parentId: "p", orderKey: "a0", name: "t", visible: true, opacity: 1, x: 50, y: 50, width: 400, height: 720, rotation: 0,
    fills: [{ r: 0, g: 0, b: 0, a: 1 }], strokes: [], kind: "text" as const, cornerRadius: 0, clipsContent: false,
    text: { content, style: { fontFamily: "", fontSize: 12, fontWeight: "", lineHeight: 1.4, align: "left" as const } },
  });
  const bars = (content: string) => {
    const { container } = render(<PageThumb page={{ id: "p", name: "1", width: 500, height: 820 }} nodes={[frame(content)]} />);
    return container.querySelectorAll('rect[fill="rgb(0 0 0)"]').length;
  };

  it("draws a full page of text as full, and a few lines as a few bars", () => {
    const paragraph = "A paragraph that is long enough to take two lines of the frame, more or less so.";
    // 720 / (12 * 1.5) = 40 lines fit: a long text fills them all (it stopped at 24, half the sheet).
    expect(bars(Array.from({ length: 60 }, () => paragraph).join("\n"))).toBe(40);
    cleanup();
    expect(bars(`${paragraph}\n${paragraph}`)).toBe(4);
  });
});
