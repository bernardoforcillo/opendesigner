import { describe, it, expect } from "vitest";
import { hyphenPoints } from "@/renderer/hyphenate";

const split = (w: string, lang?: string) => {
  const pts = hyphenPoints(w, lang);
  const out: string[] = [];
  let prev = 0;
  for (const p of pts) { out.push(w.slice(prev, p)); prev = p; }
  out.push(w.slice(prev));
  return out.join("-");
};

describe("hyphenPoints", () => {
  it("breaks before a consonant between vowels", () => {
    expect(split("typography")).toContain("-");
    expect(split("computer")).toBe("com-pu-ter");
    expect(split("camera")).toBe("ca-mera");
  });
  it("breaks double consonants and keeps clusters together", () => {
    expect(split("bottega")).toBe("bot-tega");
    expect(split("lettera")).toBe("let-tera");
    expect(split("patrono")).not.toContain("t-r");
  });
  it("never leaves fewer than two letters before or three after", () => {
    for (const w of ["abacus", "elementary", "quadrato", "ubiquity"]) {
      for (const p of hyphenPoints(w)) {
        expect(p).toBeGreaterThanOrEqual(2);
        expect(w.length - p).toBeGreaterThanOrEqual(3);
      }
    }
  });
  it("splits a word beside punctuation or after an apostrophe", () => {
    expect(split("computer,")).toBe("com-pu-ter,");
    expect(split("«camera»")).toBe("«ca-mera»");
    expect(split("dell\u2019architettura.", "it")).toBe("dell\u2019ar-chi-tet-tura.");
    expect(split("example.com/camera")).toBe("example.com/camera");
  });
  it("follows the Italian rules in Italian", () => {
    // (Three letters at least go to the next line, so "pescato-re" is not among them.)
    expect(["questo", "pescatore", "mostrare", "figliolo", "acquario", "atmosfera", "tecnica", "campagna", "occhiali", "rischiare", "incontrare", "substrato"].map((w) => split(w, "it")))
      .toEqual(["que-sto", "pe-sca-tore", "mo-strare", "fi-gliolo", "ac-qua-rio", "at-mo-sfera", "tec-nica", "cam-pa-gna", "oc-chiali", "ri-schiare", "in-con-trare", "sub-strato"]);
  });
  it.each([
    ["es", "pe-rros ca-ba-llero mu-cha-cho hom-bre es-cri-bir cons-truir pe-queño"],
    ["pt", "fi-lhos ca-mi-nho se-nhora car-roça pas-sado es-co-lher"],
    ["de", "Zu-cker ste-cken Ge-schichte wa-schen Was-ser Kir-che zwi-schen"],
    ["fr", "mon-ta-gne fa-mille main-te-nant cher-cher bi-blio-thè-que ques-tion"],
    ["en", "to-gether back-ground pic-ture chil-dren in-stead con-struct sin-gle nothing package"],
  ])("keeps the digraphs of %s whole, and breaks a group of consonants once", (lang, words) => {
    expect(words.split(" ").map((w) => split(w.replaceAll("-", ""), lang)).join(" ")).toBe(words);
  });
  it("leaves short words, digits and punctuation alone", () => {
    expect(hyphenPoints("cat")).toEqual([]);
    expect(hyphenPoints("room")).toEqual([]);
    expect(hyphenPoints("abc123def")).toEqual([]);
    expect(hyphenPoints("well-known")).toEqual([]);
  });
});
