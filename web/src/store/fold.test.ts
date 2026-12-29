import { describe, expect, it } from "vitest";
import { fold } from "@/store/fold";

describe("fold", () => {
  it("drops case and Latin accents, composed or not", () => {
    expect(fold("Télécharger")).toBe("telecharger");
    expect(fold("Cafe\u0301")).toBe("cafe");
    expect(fold("ÖFFNEN")).toBe("offnen");
  });
  it("keeps the marks of kana and whole syllables of Hangul", () => {
    expect(fold("ボード")).toBe("ボード");
    expect(fold("ホ")).not.toBe(fold("ボ"));
    expect(fold("한글")).toBe("한글");
  });
});
