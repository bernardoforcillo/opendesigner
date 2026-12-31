import { describe, expect, it } from "vitest";
import { documentLanguage, guessLanguage, languageTag } from "@/store/documentLanguage";
import { emptyScene, type NodeLite, type SceneState } from "@/store/types";

const SAID: Record<string, string> = {
  en: "The harbour was quiet and the boats that had left in the morning were not back. She looked for the lamp of the lighthouse with her brother.",
  it: "Il porto ha tre moli e un faro spento da anni. Chi arriva di notte si orienta con le campane della chiesa, che non suonano più per la nebbia.",
  fr: "Le port est calme et les bateaux partis dans la matinée ne sont pas rentrés. Elle cherche la lampe du phare avec son frère, qui est sur le quai.",
  de: "Der Hafen ist still und die Boote sind nicht zurück. Sie sucht mit dem Bruder das Licht auf dem Turm, das für die Schiffe im Nebel ist.",
  es: "El puerto está tranquilo y los barcos que salieron por la mañana no han vuelto. Ella busca con su hermano la luz del faro en las rocas, pero no se ve.",
  pt: "O porto está calmo e os barcos que saíram de manhã não voltaram. Ela procura com o irmão a luz do farol, que foi apagada para uma reparação no inverno.",
  ja: "港は静かで、朝に出た船はまだ戻っていませんでした。彼女は弟と一緒に灯台のあかりを探していましたが、霧が深くて何も見えませんでした。それでも二人は待ちました。",
  zh: "港口很安静早晨出海的船还没有回来她和弟弟一起寻找灯塔的光但是雾太浓什么也看不见他们仍然在码头上等着直到夜里教堂的钟声响起才慢慢走回家去母亲在门口等他们回来吃晚饭",
};
const withText = (content: string): SceneState => {
  const s = emptyScene("d", "d");
  s.nodes = s.nodes.set("t", { id: "t", parentId: "page1", orderKey: "a", name: "t", visible: true, opacity: 1, x: 0, y: 0, width: 90, height: 20, rotation: 0, fills: [], strokes: [], kind: "text", cornerRadius: 0,
    clipsContent: false, text: { content, style: { fontFamily: "", fontSize: 11, fontWeight: "", lineHeight: 1.4, align: "left" } } } as NodeLite);
  return s;
};

describe("the language of a document", () => {
  it("shortens the booksellers' code", () => {
    expect([languageTag("ita"), languageTag("GER"), languageTag("deu"), languageTag("fil"), languageTag("pt-BR")]).toEqual(["it", "de", "de", "fil", "pt-BR"]);
  });
  it.each(Object.entries(SAID))("recognizes %s", (lang, text) => { expect(guessLanguage(text)).toBe(lang); });
  it("does not guess from a few words, or from none it knows", () => {
    expect(guessLanguage("Il porto")).toBeNull();
    expect(guessLanguage("Lorem ipsum dolor sit amet consectetur adipiscing elit sed eiusmod tempor incididunt ut labore dolore magna aliqua")).toBeNull();
  });
  it("is what the book record says before what the text looks like, and English when nobody knows", () => {
    const s = withText(SAID.it);
    expect(documentLanguage(s)).toBe("it");
    expect(documentLanguage({ ...s, settings: { ...s.settings, book: { language: "fre" } } as SceneState["settings"] })).toBe("fr");
    expect(documentLanguage(emptyScene("d", "d"))).toBe("en");
  });
  it("is the one with more text in it, not the one with more small words", () => {
    const evening = "La sera scendeva piano sulle case del porto e nessuno parlava. ".repeat(4);
    expect(documentLanguage(withText([SAID.en, evening, evening].join("\n")))).toBe("it");
    expect(documentLanguage(withText([SAID.en, SAID.en, evening.slice(0, 120)].join("\n")))).toBe("en");
    // Lines too short to tell one by one.
    expect(documentLanguage(withText(SAID.fr.split(". ").flatMap((l) => l.match(/.{1,50}(\s|$)/g)!).join("\n")))).toBe("fr");
  });
});
