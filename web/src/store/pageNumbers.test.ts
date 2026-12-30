import { describe, expect, it } from "vitest";
import { pageAt, pageNumbers } from "@/store/pageNumbers";
import type { PageLite } from "@/store/types";

describe("pageAt", () => {
  // i, ii, iii, then 1, 2, 3: a book with a front matter.
  const pages: PageLite[] = Array.from({ length: 6 }, (_, i) => ({
    id: `p${i}`, name: "", ...(i === 0 ? { numberStyle: "i" as const } : i === 3 ? { sectionStart: true } : {}),
  }));
  const at = (typed: string) => pageAt(pages, pageNumbers(pages), typed);

  it("finds the number printed on the page, however it is written", () => {
    expect(at("ii")).toBe(1);
    expect(at("III")).toBe(2);
    expect(at("2")).toBe(4);
    expect(at(" 2–3 ")).toBe(4);
    expect(at("2-3")).toBe(4);
  });

  it("takes a number no page prints as the place in the document, and stops at the last page", () => {
    expect(at("5")).toBe(4);
    expect(at("999")).toBe(5);
  });

  it("leads nowhere from what is not a page", () => {
    for (const typed of ["", " ", "abc", "0", "-1"]) expect(at(typed)).toBe(-1);
  });
});
