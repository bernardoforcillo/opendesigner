import { describe, it, expect } from "vitest";
import { Code, ConnectError } from "@connectrpc/connect";
import { errorText } from "@/rpc/errorText";

describe("errorText", () => {
  it("leaves the protocol's code out of a server refusal", () => {
    const e = new ConnectError("the name is too long", Code.InvalidArgument);
    expect(e.message).toContain("[invalid_argument]");
    expect(errorText(e)).toBe("the name is too long");
  });

  it("keeps an ordinary error's message, and falls back for what is not an error", () => {
    expect(errorText(new Error("boom"))).toBe("boom");
    expect(errorText("plain")).toBe("plain");
    expect(errorText(undefined, "the request failed")).toBe("the request failed");
  });
});
