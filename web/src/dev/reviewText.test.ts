import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { translator } from "@/i18n";
import { reviewRule, reviewText } from "@/dev/reviewText";

const it_ = translator("it");

describe("reviewText", () => {
  it("says a finding in the reader's language, with its values", () => {
    const say = (rule: string, message: string) => reviewText({ rule, message }, it_);
    expect(say("contrast", "large text contrast is 1.70:1, below the 3.0:1 minimum (#aaaaaa on #ffffff)")).toBe("Il contrasto è 1.70:1, sotto il minimo di 3.0:1 (#aaaaaa su #ffffff).");
    expect(say("touch-target", "tap target is 20x20, below 44x44")).toBe("Quest’area da toccare è 20x20: serve almeno 44x44.");
    expect(reviewRule("touch-target", it_)).toBe("Area da toccare");
  });

  it("shows what it does not recognise as the server wrote it", () => {
    expect(reviewText({ rule: "contrast", message: "something new" }, it_)).toBe("something new");
    expect(reviewText({ rule: "new-rule", message: "something new" }, it_)).toBe("something new");
    expect(reviewRule("new-rule", it_)).toBe("new-rule");
  });

  // A sentence changed on the server would silently go back to English.
  it("knows every sentence the server's review writes", () => {
    const go = ["review.go", "consistency.go"].map((f) => readFileSync(join(process.cwd(), "../internal/review", f), "utf8")).join("\n");
    const rules = Object.fromEntries([...go.matchAll(/^\s*(Rule\w+)\s*=\s*"([^"]+)"/gm)].map((m) => [m[1]!, m[2]!]));
    const said = [...go.matchAll(/\badd\((Rule\w+), (?:\w+, )?n, "((?:[^"\\]|\\.)*)"/g)];
    expect(new Set(said.map((m) => m[1]))).toEqual(new Set(Object.keys(rules)));
    for (const [, rule, format] of said) {
      const message = format!.replace(/%q/g, '"Brand"').replace(/%s/g, "#112233").replace(/%\.?\d*[dgf]/g, "4");
      expect(reviewText({ rule: rules[rule!]!, message }, it_), message).not.toBe(message);
    }
  });
});
