import "@testing-library/jest-dom/vitest";
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { FindReplaceDialog } from "@/ui/FindReplaceDialog";
import { useScene } from "@/store/store";
import { emptyScene, type NodeLite, type TextStyleLite } from "@/store/types";

const STYLE: TextStyleLite = { fontFamily: "", fontSize: 12, fontWeight: "", lineHeight: 1.2, align: "left" };
const text = (id: string, content: string): NodeLite => ({
  id, parentId: "page1", orderKey: "a" + id, name: id, visible: true, opacity: 1, x: 0, y: 0, width: 300, height: 40, rotation: 0,
  fills: [{ r: 0, g: 0, b: 0, a: 1 }], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false, text: { content, style: STYLE },
});

afterEach(cleanup);

describe("FindReplaceDialog", () => {
  it("after Change all it says how many were changed, not 'No match.'", () => {
    const scene = emptyScene("d", "D");
    for (const n of [text("a", "Sign in"), text("b", "Sign in to continue"), text("c", "Other")]) scene.nodes = scene.nodes.set(n.id, n);
    useScene.getState().setScene(scene);
    useScene.setState({ currentPageId: "page1", selection: [], gesture: null });
    render(<FindReplaceDialog isOpen onOpenChange={() => {}} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Find" }), { target: { value: "Sign in" } });
    expect(screen.getByText(/2 matches/)).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Change to" }), { target: { value: "Log in" } });
    fireEvent.click(screen.getByRole("button", { name: "Change all" }));
    expect(screen.getByText(/2 changed\./)).toBeInTheDocument();
    expect(screen.queryByText("No match.")).toBeNull();
    expect(useScene.getState().scene?.nodes.get("a")?.text?.content).toBe("Log in");
    // A new search starts clean.
    fireEvent.change(screen.getByRole("textbox", { name: "Find" }), { target: { value: "zzz" } });
    expect(screen.queryByText(/changed\./)).toBeNull();
    expect(screen.getByText("No match.")).toBeInTheDocument();
  });

  it("Change all changes the matches past those it lists", () => {
    const scene = emptyScene("d", "D");
    scene.nodes = scene.nodes.set("a", text("a", Array.from({ length: 1300 }, () => "uno due uno uno uno uno").join("\n")));
    useScene.getState().setScene(scene);
    useScene.setState({ currentPageId: "page1", selection: [], gesture: null });
    render(<FindReplaceDialog isOpen onOpenChange={() => {}} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Find" }), { target: { value: "uno" } });
    expect(screen.getByText("More than 5000 matches")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Change to" }), { target: { value: "tre" } });
    fireEvent.click(screen.getByRole("button", { name: "Change all" }));
    expect(screen.getByText(/6500 changed\./)).toBeInTheDocument();
    expect(useScene.getState().scene?.nodes.get("a")?.text?.content).not.toContain("uno");
  });

  it("marks which of two matches in the same words each line is", () => {
    const scene = emptyScene("d", "D");
    scene.nodes = scene.nodes.set("a", text("a", "The Title of the Book"));
    useScene.getState().setScene(scene);
    useScene.setState({ currentPageId: "page1", selection: [], gesture: null });
    render(<FindReplaceDialog isOpen onOpenChange={() => {}} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Find" }), { target: { value: "the" } });
    const lines = [...screen.getByRole("list", { name: "Matches" }).querySelectorAll("li")];
    expect(lines.map((l) => l.querySelector("mark")?.textContent)).toEqual(["The", "the"]);
    expect(lines[1]).toHaveTextContent("The Title of the Book");
  });

  it("the first Next shows the first match, and Change moves on to the following one", () => {
    const scene = emptyScene("d", "D");
    for (const n of [text("a", "pay"), text("b", "pay"), text("c", "pay")]) scene.nodes = scene.nodes.set(n.id, n);
    useScene.getState().setScene(scene);
    useScene.setState({ currentPageId: "page1", selection: [], gesture: null });
    render(<FindReplaceDialog isOpen onOpenChange={() => {}} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Find" }), { target: { value: "pay" } });
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    expect(useScene.getState().selection).toEqual(["a"]);
    fireEvent.change(screen.getByRole("textbox", { name: "Change to" }), { target: { value: "buy" } });
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(useScene.getState().selection).toEqual(["b"]);
    // What is written contains what is looked for: it must not be changed over and over.
    fireEvent.change(screen.getByRole("textbox", { name: "Change to" }), { target: { value: "pay now" } });
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(useScene.getState().scene?.nodes.get("b")?.text?.content).toBe("pay now");
    expect(useScene.getState().selection).toEqual(["c"]);
  });
});
