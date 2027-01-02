import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SideWindow } from "@/shared/components/molecules/SideWindow";

const open = (label: string, onClose = vi.fn()) => ({
  onClose,
  ...render(<SideWindow label={label} width={400} className="max-h-10 overflow-auto" onClose={onClose}><h2>{label}</h2><input aria-label={`in ${label}`} /></SideWindow>),
});

describe("SideWindow", () => {
  afterEach(cleanup);

  it("leaves the page in use, takes the focus and gives it back", () => {
    render(<button type="button">behind</button>);
    const behind = screen.getByRole("button", { name: "behind" });
    behind.focus();
    const w = open("Inks");
    expect(screen.getByRole("dialog", { name: "Inks" })).toHaveFocus();
    expect(screen.getByRole("button", { name: "behind" })).toBe(behind); // not hidden from anyone
    w.unmount();
    expect(behind).toHaveFocus();
  });

  it("Escape closes it while the focus is in it, and not from the page", () => {
    const { onClose } = open("Inks");
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByLabelText("in Inks"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stands on the page, a little narrower when that is what it takes, and never in a strip too small for it", () => {
    const page = document.body.appendChild(document.createElement("div"));
    page.id = "overlay";
    const room = (width: number) => {
      page.getBoundingClientRect = () => ({ top: 44, left: 100, right: 100 + width, width, height: 600, bottom: 644, x: 100, y: 44, toJSON: () => "" });
      const w = open("Inks"), { maxWidth, top } = screen.getByRole("dialog", { name: "Inks" }).style;
      w.unmount();
      return [maxWidth, top];
    };
    expect(room(600)).toEqual(["400px", "60px"]);
    expect(room(400)).toEqual(["368px", "60px"]);
    expect(room(340)).toEqual(["400px", ""]);
    page.remove();
  });

  it("another one takes its place", () => {
    const first = open("Inks"), second = open("Styles");
    expect(first.onClose).toHaveBeenCalledTimes(1);
    expect(second.onClose).not.toHaveBeenCalled();
  });

  it("moves by its title, not by a field", () => {
    open("Inks");
    const w = screen.getByRole("dialog", { name: "Inks" });
    fireEvent.pointerDown(screen.getByLabelText("in Inks"), { button: 0, clientX: 5, clientY: 5 });
    fireEvent(window, new MouseEvent("pointermove", { clientX: 105, clientY: 65 }));
    expect(w.style.left).toBe("");
    fireEvent(screen.getByText("Inks"), new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 5, clientY: 5 }));
    fireEvent(window, new MouseEvent("pointermove", { clientX: 105, clientY: 65 }));
    fireEvent(window, new MouseEvent("pointerup"));
    fireEvent(window, new MouseEvent("pointermove", { clientX: 305, clientY: 305 }));
    expect([w.style.left, w.style.top]).toEqual(["100px", "60px"]);
  });

  it("its handle folds it to its title and back, with what was written in it", () => {
    open("Inks");
    fireEvent.change(screen.getByLabelText("in Inks"), { target: { value: "half" } });
    fireEvent.click(screen.getByRole("button", { name: "Collapse Inks" }));
    expect(screen.getByLabelText("in Inks").parentElement).toHaveClass("hidden");
    fireEvent.click(screen.getByRole("button", { name: "Expand Inks" }));
    expect(screen.getByLabelText("in Inks")).toHaveValue("half");
    expect(screen.getByLabelText("in Inks").parentElement).not.toHaveClass("hidden");
  });
});
