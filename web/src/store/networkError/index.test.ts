import { describe, expect, it } from "vitest";
import { isNetworkFailure } from "@/store/networkError";

describe("isNetworkFailure", () => {
  it("recognises a request that never got an answer, in each browser's words", () => {
    for (const m of ["[unknown] Failed to fetch", "[unknown] NetworkError when attempting to fetch resource.", "[unknown] Load failed", "[unavailable] upstream connect error"]) {
      expect(isNetworkFailure(m), m).toBe(true);
    }
  });

  it("does not mistake the server's own refusal for the network", () => {
    for (const m of ["[permission_denied] view only", "[invalid_argument] node not found", "", null, undefined]) {
      expect(isNetworkFailure(m), String(m)).toBe(false);
    }
  });
});
