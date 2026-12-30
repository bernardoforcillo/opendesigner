import { afterEach, expect, it } from "vitest";
import { currentT, registerCatalog, useLanguage } from "@/i18n";
import { arrowLabel } from "@/flow/layout";
import { issueSentence } from "@/flow/words";
import { emptyScene, type NodeLite } from "@/store/types";

afterEach(() => useLanguage.setState({ lang: "en" }));

const italian = () => {
  registerCatalog("it", {
    Click: "Clic",
    "Screen “{screen}” is a dead end: it has no exit and its type is not “End”.": "La schermata «{screen}» è un vicolo cieco.",
  });
  useLanguage.setState({ lang: "it" });
};

it("an arrow without a label says its trigger in the language of the interface", () => {
  expect(arrowLabel({ label: "", trigger: "click" })).toBe("Click");
  italian();
  expect(arrowLabel({ label: "", trigger: "click" })).toBe("Clic");
  expect(arrowLabel({ label: "Accedi", trigger: "click" })).toBe("Accedi");
});

it("a problem is said in the language of the interface, and as the server wrote it when it has no translation", () => {
  const scene = emptyScene("d", "t");
  scene.nodes = scene.nodes.set("a", { id: "a", name: "Carrello", parentId: "page1", kind: "frame" } as NodeLite);
  const issue = { kind: "dead_end", nodeId: "a", transitionId: "", message: 'Screen "Carrello" is a dead end.' };
  expect(issueSentence(scene, issue, currentT())).toBe(issue.message);
  italian();
  expect(issueSentence(scene, issue, currentT())).toBe("La schermata «Carrello» è un vicolo cieco.");
  expect(issueSentence(scene, { ...issue, kind: "new_kind" }, currentT())).toBe(issue.message);
});
