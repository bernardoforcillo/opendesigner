import { describe, expect, it } from "vitest";
import { layerLabel } from "@/store/layerName";
import { emptyScene, type NodeLite } from "@/store/types";

const node = (id: string, parentId: string, name: string, kind: NodeLite["kind"], more: Partial<NodeLite> = {}): NodeLite => ({
  id, parentId, orderKey: id, name, kind, x: 0, y: 0, width: 160, height: 160, visible: true, opacity: 1, rotation: 0, fills: [], strokes: [], cornerRadius: 0, clipsContent: false, ...more,
});
const words = (content: string): Partial<NodeLite> => ({ text: { content, style: { fontFamily: "", fontSize: 16, fontWeight: "", lineHeight: 0, align: "left" } } });
const note = (id: string, says: string) => [node(id, "p", "Sticky note", "group"), node(`${id}b`, id, "Sticky", "rect"), node(`${id}t`, id, "Sticky text", "text", words(says))];
const label = (arrow: string, ...ends: NodeLite[]) => {
  const s = emptyScene("d", "Doc");
  const n = node("arrow", "p", arrow, "vector", { meta: { "connector.from": "a", "connector.to": "b" } });
  for (const x of [...ends, n]) s.nodes = s.nodes.set(x.id, x);
  return layerLabel(s, n);
};

describe("the name of an arrow", () => {
  it("is what the notes at its ends say, as long as nobody renamed it", () => {
    const ends = [...note("a", "Ship it"), ...note("b", "Tell everyone about it")];
    expect(label("Sticky note → Sticky note", ...ends)).toBe("Ship it → Tell everyone about it");
    expect(label("Because", ...ends)).toBe("Because");
  });
  it("is the one it was born with between shapes, or when an end is gone", () => {
    expect(label("Logo → Shape", node("a", "p", "Logo", "rect"), node("b", "p", "", "ellipse"))).toBe("Logo → Ellipse");
    expect(label("Logo → Old", node("a", "p", "Logo", "rect"))).toBe("Logo → Old");
  });
});
