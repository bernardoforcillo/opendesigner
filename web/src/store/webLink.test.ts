import { expect, it } from "vitest";
import { webAddress } from "@/store/webLink";

it("completes what a person types as an address", () => {
  const cases: [string, string | null][] = [
    ["", ""], [" https://x.com/a?b=1 ", "https://x.com/a?b=1"], ["x.com", "https://x.com"], ["www.x.com/a#b", "https://www.x.com/a#b"],
    ["x.com:8080/a", "https://x.com:8080/a"], ["me@x.com", "mailto:me@x.com"], ["mailto:me@x.com", "mailto:me@x.com"],
    ["tel:+39 02 1234", "tel:+39021234"], ["+390212345", "tel:+390212345"], ["https://x.com/{{Id}}", "https://x.com/{{Id}}"],
    ["javascript:alert(1)", null], ["data:text/html,x", null], ["click here", null], ["https://", null], ["word", null],
  ];
  for (const [typed, want] of cases) expect(webAddress(typed), typed).toBe(want);
});
