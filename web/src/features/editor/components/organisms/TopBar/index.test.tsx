import { describe, it, expect, vi, afterEach } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { create } from "@bufbuild/protobuf";
import { OpSchema } from "@/gen/opendesigner/v1/opendesigner_pb";
import { useScene } from "@/store/store";
import { emptyScene } from "@/store/types";
import { TopBar } from "@features/editor/components/organisms/TopBar";

afterEach(() => { cleanup(); vi.useRealTimers(); });

const rename = () => create(OpSchema, { opId: "o1", docId: "d", kind: { case: "renamePage", value: { id: "page1", name: "Cover" } } });

describe("TopBar: still saving", () => {
  it("says so when a change takes a while to reach the server, and stops when it has", () => {
    vi.useFakeTimers();
    useScene.getState().setScene(emptyScene("d", "Untitled"));
    render(<TopBar mode="design" presence={null} onNewDocument={() => {}} connection="connected" statusLabel="Connected" />);
    act(() => { useScene.getState().applyPending(rename()); });
    // An ordinary edit is confirmed at once: nothing is said in the first moment.
    act(() => { vi.advanceTimersByTime(1000); });
    expect(screen.queryByText("Saving changes…")).toBeNull();
    act(() => { vi.advanceTimersByTime(1000); });
    expect(screen.getByText("Saving changes…")).toBeTruthy();
    expect(document.querySelector("[data-saving]")!.className).toContain("ring-2");
    act(() => { useScene.getState().apply(rename(), true); });
    expect(screen.queryByText("Saving changes…")).toBeNull();
    expect(screen.getByText("Connected")).toBeTruthy();
    expect(document.querySelector("[data-saving]")).toBeNull();
  });

  it("leaves the connection's own words when it is not connected", () => {
    vi.useFakeTimers();
    useScene.getState().setScene(emptyScene("d", "Untitled"));
    render(<TopBar mode="design" presence={null} onNewDocument={() => {}} connection="reconnecting" statusLabel="Reconnecting…" />);
    act(() => { useScene.getState().applyPending(rename()); });
    act(() => { vi.advanceTimersByTime(3000); });
    expect(screen.queryByText("Saving changes…")).toBeNull();
    expect(screen.getByText("Reconnecting…")).toBeTruthy();
  });
});
