import { expect, it } from "vitest";
import { docNameFrom, MAX_DOC_NAME } from "@/shared/docName";

it("a name made from another stays within the limit and keeps its ending", () => {
  const copy = (n: string) => `${n} (copy)`;
  expect(docNameFrom("Recent", copy)).toBe("Recent (copy)");
  expect(docNameFrom("a".repeat(113), copy)).toBe(`${"a".repeat(113)} (copy)`);
  const long = docNameFrom("📘".repeat(120), copy);
  expect([...long]).toHaveLength(MAX_DOC_NAME);
  expect([...docNameFrom("Doc", (n) => `${n} — ${"v".repeat(120)}`)]).toHaveLength(MAX_DOC_NAME);
  expect(long.endsWith("📘… (copy)")).toBe(true);
});
