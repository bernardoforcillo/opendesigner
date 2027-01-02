import "@testing-library/jest-dom/vitest";
import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent, act, cleanup, within } from "@testing-library/react";
import { DataMergeDialog } from "@/ui/DataMergeDialog";
import { useScene } from "@/store/store";
import { emptyScene } from "@/store/types";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";

beforeEach(() => {
  cleanup();
  const s = emptyScene("d", "Doc");
  s.nodes = s.nodes.set("t", { id: "t", parentId: "page1", orderKey: "a", name: "t", visible: true, opacity: 1, x: 0, y: 0, width: 100, height: 20, rotation: 0, fills: [], strokes: [], kind: "text", cornerRadius: 0, clipsContent: false, text: { content: "Hi {{Name}}", style: { fontFamily: "", fontSize: 16, fontWeight: "", lineHeight: 0, align: "left" } } });
  act(() => {
    useScene.getState().setScene(s);
    useScene.getState().setSync({ submit(op: Op) { useScene.getState().applyPending(op); useScene.getState().apply(op); } });
  });
});

describe("DataMergeDialog", () => {
  it("renders nothing while closed", () => {
    const { container } = render(<DataMergeDialog isOpen={false} onOpenChange={() => {}} />);
    expect(container.innerHTML).toBe("");
  });

  it("counts records, warns about a field with no column, and adds the pages", () => {
    render(<DataMergeDialog isOpen onOpenChange={() => {}} />);
    expect(screen.getByText(/placeholders: \{\{Name\}\}/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Table"), { target: { value: "Other\n1" } });
    expect(screen.getByRole("alert").textContent).toMatch(/No column for \{\{Name\}\}/);
    // Nothing would be filled in: the pages would all be the same.
    expect(screen.getByRole("button", { name: "Create merged pages" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Table"), { target: { value: "Name\nAda\nGrace" } });
    expect(screen.getByRole("status").textContent).toMatch(/2 records/);
    fireEvent.click(screen.getByText("Create merged pages"));
    const after = useScene.getState().scene!;
    expect(after.pages).toHaveLength(3);
    const contents = [...after.nodes.values()].map((n) => n.text?.content).sort();
    expect(contents).toEqual(["Hi Ada", "Hi Grace", "Hi {{Name}}"]);
  });

  it("puts a field of the table on the page, each under the one before, until all are there", () => {
    render(<DataMergeDialog isOpen onOpenChange={() => {}} />);
    fireEvent.change(screen.getByLabelText("Table"), { target: { value: "Name,City,Role\nAda,A city with a longer name,Poet" } });
    const fields = () => within(screen.getByRole("group", { name: "Put on the page" })).getAllByRole("button").map((b) => b.textContent);
    expect(fields()).toEqual(["City", "Role"]); // the page has {{Name}} already
    fireEvent.click(screen.getByRole("button", { name: "City" }));
    expect(fields()).toEqual(["Role"]);
    fireEvent.click(screen.getByRole("button", { name: "Role" }));
    expect(screen.queryByRole("group", { name: "Put on the page" })).toBeNull();
    const made = (words: string) => [...useScene.getState().scene!.nodes.values()].find((n) => n.text?.content === words)!;
    expect(made("{{Role}}").x).toBe(made("{{City}}").x);
    expect(made("{{City}}").width).toBeGreaterThan(200); // room for its longest value
    expect(made("{{Role}}").y).toBeGreaterThanOrEqual(made("{{City}}").y + made("{{City}}").height);
  });

  it("leaves the page in use, follows what is written there, and keeps the table when closed and opened again", () => {
    const { rerender } = render(<DataMergeDialog isOpen onOpenChange={() => {}} />);
    expect(screen.getByRole("dialog", { name: "Data merge" })).not.toHaveAttribute("aria-modal", "true");
    fireEvent.change(screen.getByLabelText("Table"), { target: { value: "Name,City\nAda,London" } });
    act(() => {
      const s = useScene.getState().scene!, n = s.nodes.get("t")!;
      useScene.setState({ scene: { ...s, nodes: s.nodes.set("t", { ...n, text: { ...n.text!, content: "{{Name}}, {{City}}" } }) } });
    });
    expect(screen.getByText(/placeholders: \{\{Name\}\} \{\{City\}\}/)).toBeInTheDocument();
    rerender(<DataMergeDialog isOpen={false} onOpenChange={() => {}} />);
    rerender(<DataMergeDialog isOpen onOpenChange={() => {}} />);
    expect(screen.getByLabelText("Table")).toHaveValue("Name,City\nAda,London");
  });
});
