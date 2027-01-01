import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NameField } from "@/shared/components/atoms/NameField";

afterEach(cleanup);

const leave = (value: string) => {
  const field = screen.getByRole("textbox", { name: "Style name" });
  fireEvent.focus(field);
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
  return field;
};

describe("NameField", () => {
  it("tells a new name once, trimmed", () => {
    const onRename = vi.fn();
    render(<NameField label="Style name" name="Title" onRename={onRename} />);
    leave("  Heading ");
    expect(onRename.mock.calls).toEqual([["Heading"]]);
  });

  it("takes its name back when it is left empty, and says nothing", () => {
    const onRename = vi.fn();
    render(<NameField label="Style name" name="Title" onRename={onRename} />);
    expect(leave("   ")).toHaveValue("Title");
    expect(leave("Title ")).toHaveValue("Title");
    expect(onRename).not.toHaveBeenCalled();
  });

  it("opens with the name selected for something just made, and lets go of it once renamed", () => {
    const { rerender } = render(<NameField isNew label="Style name" name="Style 1" onRename={() => {}} />);
    const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Style name" });
    expect(document.activeElement).toBe(field);
    expect(field.value.slice(field.selectionStart!, field.selectionEnd!)).toBe("Style 1");
    rerender(<NameField isNew label="Style name" name="Heading" onRename={() => {}} />);
    expect(document.activeElement).toBe(document.body);
  });

  it("shows a name changed from elsewhere", () => {
    const { rerender } = render(<NameField label="Style name" name="Title" onRename={() => {}} />);
    rerender(<NameField label="Style name" name="Heading" onRename={() => {}} />);
    expect(screen.getByRole("textbox", { name: "Style name" })).toHaveValue("Heading");
  });
});
