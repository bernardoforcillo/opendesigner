import "@testing-library/jest-dom/vitest";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";

const start = vi.fn();
const stop = vi.fn();
const postIntent = vi.fn();
const cancelIntent = vi.fn();
vi.mock("@/rpc/intents", () => ({
  IntentsClient: class { constructor(public docId: string) {} start = start; stop = stop; },
  postIntent: (...a: unknown[]) => postIntent(...a),
  cancelIntent: (...a: unknown[]) => cancelIntent(...a),
}));

import { ActionsPalette } from "@/ui/shell/ActionsPalette";
import { useActionsPalette } from "@/store/actions";
import { useScene } from "@/store/store";
import { useAccess } from "@/rpc/access";
import { useIntents } from "@/store/intents";
import { newPeer, usePresence } from "@/store/presence";

const open = () => act(() => useActionsPalette.getState().setOpen(true));
const box = () => screen.getByRole("combobox", { name: /Search/ });
const type = (v: string) => fireEvent.change(box(), { target: { value: v } });

describe("ActionsPalette: the agent's inbox", () => {
  const written: string[] = [];
  beforeEach(() => {
    written.length = 0;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: (x: string) => { written.push(x); return Promise.resolve(); } } });
    useActionsPalette.getState().setOpen(false);
    useScene.setState({ scene: { id: "doc-1", name: "Shop", pages: [], nodes: new Map(), components: {}, variables: {}, textStyles: {} } as never, selection: [] });
    useAccess.setState({ role: "edit" });
    useIntents.getState().set([]);
    usePresence.setState({ peers: {} });
    postIntent.mockReset().mockResolvedValue({});
    cancelIntent.mockReset().mockResolvedValue({});
    start.mockReset(); stop.mockReset();
  });
  afterEach(() => { cleanup(); useScene.setState({ scene: null }); useAccess.setState({ role: null }); });

  it("watches the inbox of the open document and stops when it goes", () => {
    const { unmount } = render(<ActionsPalette actions={[]} />);
    expect(start).toHaveBeenCalledTimes(1);
    unmount();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("posts the request with the context prompt instead of copying it, and clears the box", async () => {
    render(<ActionsPalette actions={[]} />);
    open();
    type("round the buttons");
    await act(async () => { fireEvent.keyDown(box(), { key: "Enter" }); });
    expect(postIntent).toHaveBeenCalledTimes(1);
    const [doc, text, prompt] = postIntent.mock.calls[0] as [string, string, string];
    expect(doc).toBe("doc-1");
    expect(text).toBe("round the buttons");
    expect(prompt).toContain("Request: round the buttons");
    expect(written).toEqual([]);
    // Nobody is listening yet, and the confirmation says so instead of promising an agent that is not there.
    expect(screen.getByRole("status")).toHaveTextContent("No agent is connected yet");
    expect(box()).toHaveValue("");
  });

  it("with an agent connected, the confirmation says that agent will pick the request up", async () => {
    usePresence.setState({ peers: { "mcp-1": newPeer("mcp-1", "Claude") } });
    render(<ActionsPalette actions={[]} />);
    open();
    type("round the buttons");
    await act(async () => { fireEvent.keyDown(box(), { key: "Enter" }); });
    expect(screen.getByRole("status")).toHaveTextContent("will pick it up");
  });

  it("copies the prompt when the server cannot take the request", async () => {
    postIntent.mockRejectedValue(new Error("down"));
    render(<ActionsPalette actions={[]} />);
    open();
    type("do it");
    await act(async () => { fireEvent.keyDown(box(), { key: "Enter" }); });
    expect(written[0]).toContain("Request: do it");
    expect(screen.getByRole("status")).toHaveTextContent("Copied");
  });

  it("copies the prompt for a person who can only view, since posting needs edit access", async () => {
    useAccess.setState({ role: "view" });
    render(<ActionsPalette actions={[]} />);
    open();
    type("do it");
    await act(async () => { fireEvent.keyDown(box(), { key: "Enter" }); });
    expect(postIntent).not.toHaveBeenCalled();
    expect(written[0]).toContain("Request: do it");
  });

  it("shows how the agent is doing, open requests first, and cancels one", () => {
    useIntents.getState().set([
      { id: "a", text: "old finished", status: "done", summary: "Rounded 4 buttons.", updatedMs: 300, claimedBy: "mcp-1" },
      { id: "b", text: "in progress", status: "working", summary: "", updatedMs: 100, claimedBy: "mcp-1" },
    ]);
    render(<ActionsPalette actions={[]} />);
    open();
    const items = screen.getAllByRole("listitem").filter((li) => li.closest("ul")?.getAttribute("aria-label") === "Agent requests");
    expect(items[0]).toHaveTextContent("in progress");
    expect(items[0]).toHaveTextContent("Agent is working");
    expect(items[1]).toHaveTextContent("Rounded 4 buttons.");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(cancelIntent).toHaveBeenCalledWith("doc-1", "b");
    expect(screen.getAllByRole("button", { name: "Cancel" })).toHaveLength(1); // the finished one has none
  });

  describe("the connection footnote", () => {
    const note = () => screen.queryByLabelText("Agent connection");

    it("stays out of the way until something is typed or requested", () => {
      render(<ActionsPalette actions={[]} />);
      open();
      expect(note()).toBeNull();
    });

    it("says no agent is connected when only people are in the document", () => {
      usePresence.setState({ peers: { "web-1": newPeer("web-1", "Ana") } });
      render(<ActionsPalette actions={[]} />);
      open();
      type("make it pop");
      expect(note()).toHaveTextContent("No agent connected");
    });

    it("names the agents that joined, told apart by their mcp- client id", () => {
      usePresence.setState({ peers: { "web-1": newPeer("web-1", "Ana"), "mcp-1": newPeer("mcp-1", "Claude") } });
      render(<ActionsPalette actions={[]} />);
      open();
      type("make it pop");
      expect(note()).toHaveTextContent("Agent connected: Claude");
      expect(note()).not.toHaveTextContent("Ana");
    });

    it("also shows while earlier requests are listed", () => {
      useIntents.getState().set([{ id: "a", text: "x", status: "pending", summary: "", updatedMs: 1, claimedBy: "" }]);
      render(<ActionsPalette actions={[]} />);
      open();
      expect(note()).toHaveTextContent("No agent connected");
    });
  });
});
