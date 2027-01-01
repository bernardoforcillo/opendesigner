import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { useChosenOnOpen } from "@/shared/hooks/chosenOnOpen";

function setup(open: boolean, inUse: string | null, ids: string[]) {
  return renderHook((p: { open: boolean; inUse: string | null; ids: string[] }) => {
    const [chosen, setChosen] = useState<string | null>(null);
    useChosenOnOpen(p.open, setChosen, p.inUse, p.ids);
    return { chosen, setChosen };
  }, { initialProps: { open, inUse, ids } });
}

describe("useChosenOnOpen", () => {
  it("opens on what the selection uses, else the last one, else the first", () => {
    const h = setup(false, null, []);
    expect(h.result.current.chosen).toBeNull();
    h.rerender({ open: true, inUse: null, ids: ["a", "b", "c"] });
    expect(h.result.current.chosen).toBe("a");
    act(() => h.result.current.setChosen("b"));
    h.rerender({ open: false, inUse: null, ids: [] });
    h.rerender({ open: true, inUse: null, ids: ["a", "b", "c"] });
    expect(h.result.current.chosen).toBe("b");
    h.rerender({ open: false, inUse: null, ids: [] });
    h.rerender({ open: true, inUse: "c", ids: ["a", "b", "c"] });
    expect(h.result.current.chosen).toBe("c");
  });

  it("a deletion leaves nothing chosen: the next one is not put under the same button", () => {
    const h = setup(true, null, ["a", "b"]);
    act(() => h.result.current.setChosen(null));
    h.rerender({ open: true, inUse: null, ids: ["b"] });
    expect(h.result.current.chosen).toBeNull();
  });
});
