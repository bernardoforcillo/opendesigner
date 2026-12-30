import { expect, it } from "vitest";
import { act, fireEvent, renderHook } from "@testing-library/react";
import { useHeldWhilePressed } from "@/shared/hooks/heldWhilePressed";

it("keeps the value while something is pressed and catches up on release", () => {
  const { result, rerender } = renderHook(({ v }) => useHeldWhilePressed(v), { initialProps: { v: "connected" } });
  act(() => void fireEvent.pointerDown(document.body));
  rerender({ v: "reconnecting" });
  expect(result.current).toBe("connected");
  act(() => void fireEvent.pointerUp(document.body));
  expect(result.current).toBe("reconnecting");
  rerender({ v: "connected" });
  expect(result.current).toBe("connected");
});
