import { afterEach, expect, it, vi } from "vitest";
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CommitField } from "@/ui/fields/CommitField";
import { useSettleFieldOnPress } from "@/shared/hooks/settleField";

afterEach(cleanup);

function Panel({ saved, own }: { saved: (v: string) => void; own?: boolean }) {
  useSettleFieldOnPress();
  const [on, setOn] = useState("a");
  return (
    <>
      <div onPointerDown={() => setOn("b")}>other layer</div>
      <div {...(own ? { "data-own-focus": true } : {})}>{on === "a" && <CommitField label="Name" value="" onCommit={(v) => saved(`${on}: ${v}`)} />}</div>
    </>
  );
}

it("saves what was typed, on the layer it was typed for, when a press selects another one", () => {
  const saved = vi.fn();
  render(<Panel saved={saved} />);
  const field = screen.getByLabelText("Name");
  field.focus();
  fireEvent.change(field, { target: { value: "x.com" } });
  fireEvent.pointerDown(field); // a press in the field itself is not leaving it
  expect(saved).not.toHaveBeenCalled();
  fireEvent.pointerDown(screen.getByText("other layer"));
  expect(saved).toHaveBeenCalledExactlyOnceWith("a: x.com");
  expect(screen.queryByLabelText("Name")).toBeNull();
});

it("leaves alone a field that looks after its own focus", () => {
  render(<Panel saved={() => {}} own />);
  const field = screen.getByLabelText("Name");
  field.focus();
  fireEvent.pointerDown(document.body);
  expect(document.activeElement).toBe(field);
});
