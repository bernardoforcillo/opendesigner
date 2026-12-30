import { describe, expect, it } from "vitest";
import { linkAround, linkOf, webAddress } from "@/store/webLink";
import type { NodeLite } from "@/store/types";

it("completes what a person types as an address", () => {
  const cases: [string, string | null][] = [
    ["", ""], [" https://x.com/a?b=1 ", "https://x.com/a?b=1"], ["x.com", "https://x.com"], ["www.x.com/a#b", "https://www.x.com/a#b"],
    ["x.com:8080/a", "https://x.com:8080/a"], ["me@x.com", "mailto:me@x.com"], ["mailto:me@x.com", "mailto:me@x.com"],
    ["tel:+39 02 1234", "tel:+39021234"], ["+390212345", "tel:+390212345"], ["https://x.com/{{Id}}", "https://x.com/{{Id}}"],
    ["javascript:alert(1)", null], ["data:text/html,x", null], ["click here", null], ["https://", null], ["word", null],
  ];
  for (const [typed, want] of cases) expect(webAddress(typed), typed).toBe(want);
});

describe("linkOf and linkAround", () => {
  const n = (id: string, parentId: string, url?: string) => ({ id, parentId, meta: url === undefined ? undefined : { "link.url": url } }) as unknown as NodeLite;
  it("gives no link for what no page may open, nor for a field nobody filled", () => {
    expect(linkOf(n("a", "p", "x.com"))).toBe("https://x.com");
    expect(linkOf(n("a", "p", "javascript:alert(1)"))).toBeNull();
    expect(linkOf(n("a", "p", "https://x.com/{{Code}}"))).toBeNull();
    expect(linkOf(n("a", "p"))).toBeNull();
  });
  it("takes the nearest one around", () => {
    const m = new Map([n("f", "p", "https://f.com"), n("g", "f"), n("t", "g"), n("u", "g", "https://u.com")].map((x) => [x.id, x]));
    expect(linkAround(m, m.get("t")!)).toBe("https://f.com");
    expect(linkAround(m, m.get("u")!)).toBe("https://u.com");
  });
});
