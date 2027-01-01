import "@testing-library/jest-dom/vitest";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { ContextMenuHost } from "@/ui/ContextMenu";
import { ComponentsPanel } from "@/ui/ComponentsPanel";
import { useScene } from "@/store/store";
import { useAccess } from "@/rpc/access";
import { emptyScene } from "@/store/types";
import type { NodeLite } from "@/store/types";

// SyncClient double: records the ops ON THE WIRE and models a server that accepts
// and ECHOES at once (applyPending + apply), like the other panel tests.
class FakeSync {
  sent: Op[] = [];
  submit(op: Op) {
    this.sent.push(op);
    useScene.getState().applyPending(op);
    useScene.getState().apply(op);
  }
}

// A master FRAME at (100,100), 200x120: contentWorldBounds returns its
// own box (a frame has its own geometry), so the placed instance takes
// that size.
function frameNode(id: string, over: Partial<NodeLite> = {}): NodeLite {
  return {
    id, parentId: "page1", orderKey: "a000001", name: "", visible: true, opacity: 1,
    x: 100, y: 100, width: 200, height: 120, rotation: 0,
    fills: [], strokes: [], kind: "frame", cornerRadius: 0, clipsContent: false, ...over,
  };
}

function installWithComponent() {
  const scene = emptyScene("doc-1", "Untitled");
  scene.nodes = scene.nodes.set("master", frameNode("master"));
  scene.components["cmp1"] = { rootNodeId: "master", name: "Button" };
  // setScene: installs a COHERENT scene (view and confirmed aligned, queue
  // empty, history cleared), like in the other panel tests.
  useScene.getState().setScene(scene);
}

let sync: FakeSync;

beforeEach(() => {
  sync = new FakeSync();
  useScene.setState({ selection: [], gesture: null });
  useScene.getState().setSync(sync);
});

afterEach(cleanup);

describe("empty state", () => {
  it("without components shows the empty state and lists nothing", () => {
    useScene.getState().setScene(emptyScene("doc-1", "Untitled"));
    render(<ComponentsPanel />);
    expect(screen.getByText("No components")).toBeInTheDocument();
    // The way to make one is there, greyed until there is a layer to make it from.
    expect(screen.getByRole("button", { name: "Create component" })).toBeDisabled();
  });

  it("someone who cannot edit is not told how to make a component", () => {
    useScene.getState().setScene(emptyScene("doc-1", "Untitled"));
    useAccess.setState({ role: "view" });
    try {
      render(<ComponentsPanel />);
      expect(screen.getByText("This document has no reusable components yet.")).toBeInTheDocument();
      expect(screen.queryByText(/Ctrl\+Alt\+K/)).toBeNull();
    } finally {
      useAccess.setState({ role: null });
    }
  });
});

describe("component list", () => {
  it("shows a button for each component, with its name", () => {
    installWithComponent();
    render(<ComponentsPanel />);
    expect(screen.getByRole("button", { name: "Button" })).toBeInTheDocument();
  });
});

describe("right click on a component", () => {
  it("places it, or shows where the original is", () => {
    installWithComponent();
    render(<><ComponentsPanel /><ContextMenuHost /></>);
    fireEvent.contextMenu(screen.getByRole("button", { name: "Button" }));
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent!.trim())).toEqual(["Insert", "Go to main component", "Variants and properties…"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Go to main component" }));
    expect(useScene.getState().selection).toEqual(["master"]);
    expect(sync.sent).toHaveLength(0);
  });
});

describe("variants", () => {
  // Each had a card: a button in six states filled the list with six times the same name.
  it("a set is one card, with how many variants it has, and places its first one", async () => {
    const scene = emptyScene("doc-1", "Untitled");
    for (const id of ["m1", "m2"]) scene.nodes = scene.nodes.set(id, frameNode(id));
    scene.componentSets = { s: { id: "s", name: "Button", axes: [{ name: "State", options: ["default", "hover"] }] } };
    scene.components = {
      b: { rootNodeId: "m2", name: "Button hover", setId: "s", variant: { State: "hover" } },
      z: { rootNodeId: "m1", name: "Button main", setId: "s", variant: { State: "default" } },
    };
    useScene.getState().setScene(scene);
    render(<ComponentsPanel />);
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByText("2 variants")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Button" }));
    const id = useScene.getState().selection[0]!;
    expect(useScene.getState().scene!.nodes.at(id).instance?.componentId).toBe("z");
  });
});

describe("placing an instance", () => {
  it("emits ONE CreateNode of a node of kind instance, under the current page, and selects it", async () => {
    installWithComponent();
    render(<ComponentsPanel />);
    const user = userEvent.setup();
    const undoBefore = useScene.getState().undoStack.length;

    await user.click(screen.getByRole("button", { name: "Button" }));

    // ONE single op on the wire: a CreateNode with an `instance` shape that points to the
    // component.
    expect(sync.sent).toHaveLength(1);
    const op = sync.sent[0];
    expect(op.kind.case).toBe("createNode");
    if (op.kind.case !== "createNode") throw new Error("wrong kind");
    const node = op.kind.value.node!;
    expect(node.parentId).toBe("page1"); // the current page
    expect(node.shape.case).toBe("instance");
    if (node.shape.case === "instance") {
      expect(node.shape.value.componentId).toBe("cmp1");
      expect(node.shape.value.overrides).toEqual([]);
    }
    // Size from the master (200x120 frame at 100,100), and beside it with a gap of 20.
    expect(node.width).toBe(200);
    expect(node.height).toBe(120);
    expect(node.x).toBe(320);
    expect(node.y).toBe(100);

    // Selected after creation, and it really is an instance in the scene.
    const scene = useScene.getState().scene!;
    expect(useScene.getState().selection).toEqual([node.id]);
    expect(scene.nodes.at(node.id)?.kind).toBe("instance");
    // One gesture, one undo entry.
    expect(useScene.getState().undoStack.length).toBe(undoBefore + 1);
    expect(useScene.getState().gesture).toBeNull();
  });

  it("the placed instance is undone with Ctrl+Z (a single gesture)", async () => {
    installWithComponent();
    render(<ComponentsPanel />);
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Button" }));
    const instId = useScene.getState().selection[0];
    expect(useScene.getState().scene!.nodes.at(instId)).toBeDefined();

    useScene.getState().undo();

    expect(useScene.getState().scene!.nodes.at(instId)).toBeUndefined();
    expect(useScene.getState().undoStack).toHaveLength(0);
    expect(useScene.getState().redoStack).toHaveLength(1);
  });

  it("dragged onto the canvas it lands there, and a click still places one", async () => {
    installWithComponent();
    const canvas = document.createElement("canvas");
    canvas.id = "scene";
    document.body.append(canvas);
    const under = document.elementFromPoint;
    document.elementFromPoint = (x) => (x > 200 ? canvas : document.body);
    try {
      render(<ComponentsPanel />);
      const card = screen.getByRole("button", { name: "Button" });
      const at = (type: string, x: number, y: number) => new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 });
      const drag = (x: number, y: number) => {
        card.dispatchEvent(at("pointerdown", 10, 10));
        window.dispatchEvent(at("pointermove", x, y));
      };
      const placed = () => [...useScene.getState().scene!.nodes.values()].filter((n) => n.kind === "instance");
      drag(600, 500);
      expect(useScene.getState().layoutDrop?.ghost).toMatchObject({ x: 500, y: 440, width: 200, height: 120 });
      window.dispatchEvent(at("pointerup", 600, 500));
      expect(placed()).toEqual([expect.objectContaining({ x: 500, y: 440 })]);
      expect(useScene.getState().layoutDrop).toBeNull();
      // Let go on the panel, or given up with Esc: nothing.
      drag(100, 500);
      window.dispatchEvent(at("pointerup", 100, 500));
      drag(600, 500);
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      window.dispatchEvent(at("pointerup", 600, 500));
      expect(placed()).toHaveLength(1);
      await userEvent.click(card);
      expect(placed()).toHaveLength(2);
    } finally {
      document.elementFromPoint = under;
      canvas.remove();
    }
  });
});
