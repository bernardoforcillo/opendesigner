import { describe, expect, it } from "vitest";
import { calc, isCalc, millis } from "@/shared/calc";

describe("calc", () => {
  it("works out what is typed in a numeric field", () => {
    const cases: [string, number | null][] = [
      ["12.5", 12.5], ["12,5", 12.5], ["-5", -5], ["100+20", 120], ["200 / 4", 50], ["(10+5)*2", 30], ["10+5*2", 20],
      ["-30+10", -20], ["1,5+1", 2.5], ["10--5", 15], ["9-3-2", 4], [",5", 0.5],
      ["", null], ["10+", null], ["(3", null], ["3)", null], ["1.2.3", null], ["1/0", null], ["abc", null], ["*2", null],
    ];
    for (const [typed, value] of cases) expect([typed, calc(typed)]).toEqual([typed, value]);
  });
  it("lets through only what a sum is made of", () => {
    expect(["1+", "(", "2,"].every(isCalc)).toBe(true);
    expect(isCalc("12px")).toBe(false);
  });
});

describe("millis", () => {
  it("takes a time the way the field's example writes it", () => {
    expect(["300", "300 ms", "300ms", "0,3 s", "100+50", ""].map((v) => millis(v, 7))).toEqual([300, 300, 300, 300, 150, 0]);
    expect(["soon", "-5", "ms"].map((v) => millis(v, 7))).toEqual([7, 7, 7]);
  });
});
