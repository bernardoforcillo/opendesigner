import { describe, expect, it } from "vitest";
import { fadeMask } from "@/shared/hooks/useScrollFade";

describe("fadeMask", () => {
  it("is absent when everything fits", () => {
    expect(fadeMask(false, false)).toBeUndefined();
  });

  it("fades only the side that has more", () => {
    expect(fadeMask(false, true)).toBe("linear-gradient(to right, #000, #000 calc(100% - 28px), transparent)");
    expect(fadeMask(true, false)).toBe("linear-gradient(to right, transparent, #000 28px, #000)");
    expect(fadeMask(true, true)).toBe("linear-gradient(to right, transparent, #000 28px, #000 calc(100% - 28px), transparent)");
  });
});
