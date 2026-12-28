import { describe, expect, it } from "vitest";
import { modKey } from "@/ui/modKey";

describe("modKey", () => {
  it("names the key the keyboard has: Cmd on a Mac, Ctrl elsewhere", () => {
    expect(modKey("Z", false, true)).toBe("⌘Z");
    expect(modKey("Z", true, true)).toBe("⇧⌘Z");
    expect(modKey("Z", false, false)).toBe("Ctrl+Z");
    expect(modKey("Z", true, false)).toBe("Ctrl+⇧Z");
  });
});
