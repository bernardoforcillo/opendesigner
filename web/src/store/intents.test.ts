import { describe, it, expect } from "vitest";
import { workingOn, type IntentLite } from "@/store/intents";

const i = (over: Partial<IntentLite>): IntentLite => ({ id: "x", text: "t", status: "working", summary: "", updatedMs: 1, claimedBy: "mcp-1", ...over });

describe("workingOn", () => {
  it("maps each agent to the request it is working on", () => {
    expect(workingOn([i({ id: "a", text: "round the buttons" }), i({ id: "b", text: "fix the header", claimedBy: "mcp-2" })])).toEqual({
      "mcp-1": "round the buttons", "mcp-2": "fix the header",
    });
  });

  it("ignores requests that are waiting, finished or cancelled", () => {
    expect(workingOn([i({ status: "pending", claimedBy: "" }), i({ status: "done" }), i({ status: "failed" }), i({ status: "cancelled" })])).toEqual({});
  });

  it("takes the most recent one when an agent has several open", () => {
    expect(workingOn([i({ text: "new", updatedMs: 9 }), i({ text: "old", updatedMs: 2 })])).toEqual({ "mcp-1": "new" });
  });
});
