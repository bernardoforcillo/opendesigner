import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Dialog, Modal, ModalOverlay } from "react-aria-components";
import { dialogInFront, keepKeysInDialog, windowInFront } from "@/shared/dialogs";

function Once() {
  const [open, setOpen] = useState(true);
  const [done, setDone] = useState(false);
  return (
    <>
      <button type="button">Behind</button>
      <ModalOverlay isOpen={open} onOpenChange={setOpen} isDismissable>
        <Modal><Dialog aria-label="Box"><button type="button" disabled={done} onClick={() => setDone(true)}>Go</button></Dialog></Modal>
      </ModalOverlay>
    </>
  );
}

describe("keys with a dialog in front", () => {
  let stop = () => {};
  const behind = vi.fn();
  beforeEach(() => { stop = keepKeysInDialog(); behind.mockClear(); window.addEventListener("keydown", behind); });
  afterEach(() => { stop(); window.removeEventListener("keydown", behind); cleanup(); });

  it("Escape closes it after its focused button turned itself off", () => {
    render(<Once />);
    const go = screen.getByRole("button", { name: "Go" });
    go.focus();
    go.blur(); // what a browser does with a button that is disabled; this one would keep it
    fireEvent.click(go);
    expect(document.activeElement).toBe(document.body);
    expect(windowInFront()).toBe(screen.getByRole("dialog"));
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(dialogInFront()).toBeNull();
  });

  it("a key does not reach what is behind as if nothing were open", () => {
    render(<Once />);
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document.body, { key: "Delete" });
    expect(behind.mock.calls.every(([e]) => (e as KeyboardEvent).target === screen.getByRole("dialog"))).toBe(true);
    // Undo still works.
    (document.activeElement as HTMLElement).blur();
    behind.mockClear();
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(behind).toHaveBeenCalledTimes(1);
  });

  it("without a dialog, keys go where they went", () => {
    render(<button type="button">Behind</button>);
    fireEvent.keyDown(document.body, { key: "Delete" });
    expect(behind).toHaveBeenCalledTimes(1);
    expect((behind.mock.calls[0]![0] as KeyboardEvent).target).toBe(document.body);
  });
});
