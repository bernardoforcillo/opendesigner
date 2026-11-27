import { describe, it, expect } from "vitest";
import { buildIntentPrompt, intentContextOf, type IntentContext } from "@features/agent";

const kit = { components: ["Button"], colorVariables: ["brand"], textStyles: ["Body"] };
const ctx = (over: Partial<IntentContext> = {}): IntentContext => ({ docName: "Shop", pageName: "Home", mode: "design", selection: [], selectionCount: 0, kit, ...over });

describe("buildIntentPrompt", () => {
  it("passes the request through unchanged and names where the person is", () => {
    const p = buildIntentPrompt("  make the buttons rounder ", ctx());
    expect(p).toContain("Request: make the buttons rounder");
    expect(p).toContain('document "Shop", page "Home", design mode');
  });

  it("tells the agent what 'this' means: the selection, or that nothing is selected", () => {
    expect(buildIntentPrompt("x", ctx())).toContain("Nothing is selected");
    const p = buildIntentPrompt("x", ctx({ selection: [{ id: "n1", name: "Pay", kind: "frame" }], selectionCount: 1 }));
    expect(p).toContain('frame "Pay" (n1)');
    expect(p).not.toContain("Nothing is selected");
  });

  it("says when the selection was cut short", () => {
    expect(buildIntentPrompt("x", ctx({ selection: [{ id: "a", name: "A", kind: "rect" }], selectionCount: 30 }))).toContain("Selected (30)");
  });

  it("carries the kit and keeps sharing out of the agent's hands", () => {
    const p = buildIntentPrompt("x", ctx());
    expect(p).toContain('components: "Button"');
    expect(p).toContain("Sharing and protecting a document are left to the person");
  });
});

describe("intentContextOf", () => {
  it("is empty without a document", () => {
    expect(intentContextOf(null, [], null, "board")).toMatchObject({ docName: "", pageName: "", selectionCount: 0, mode: "board" });
  });
});
