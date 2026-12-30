import { expect, it } from "vitest";
import { placeSheets, sheetRects } from "@/renderer/paper";
import type { PageLite } from "@/store/types";

const page = (id: string, more: Partial<PageLite> = {}): PageLite => ({ id, name: id, ...more });
const scene = { pages: [page("a", { width: 100, height: 200 }), page("b", { width: 100, height: 200 }), page("free")] };
const cam = { x: 10, y: 20, zoom: 2 };

it("a sized page has a sheet where the camera puts it, a page without a size has none", () => {
  expect(sheetRects(scene, "a", null, cam, 1000, 1000)).toEqual([{ x: 10, y: 20, width: 200, height: 400 }, null]);
  expect(sheetRects(scene, "free", null, cam, 1000, 1000)).toEqual([null, null]);
});

it("a spread has the facing page's sheet beside it", () => {
  expect(sheetRects(scene, "a", { pageId: "b", dx: 100 }, cam, 1000, 1000)[1]).toEqual({ x: 210, y: 20, width: 200, height: 400 });
});

it("a sheet is cut to the view, and is nothing outside it", () => {
  expect(sheetRects(scene, "a", null, { x: -5000, y: -5000, zoom: 200 }, 800, 600)[0]).toEqual({ x: 0, y: 0, width: 800, height: 600 });
  expect(sheetRects(scene, "a", null, { x: 5000, y: 0, zoom: 1 }, 800, 600)[0]).toBeNull();
});

it("places the elements and hides the ones without a sheet", () => {
  const host = document.createElement("div");
  host.append(document.createElement("div"), document.createElement("div"));
  placeSheets(host, [{ x: 1, y: 2, width: 3, height: 4 }, null]);
  const [a, b] = [...host.children] as HTMLElement[];
  expect([a.style.left, a.style.top, a.style.width, a.style.height, a.style.display]).toEqual(["1px", "2px", "3px", "4px", "block"]);
  expect(b.style.display).toBe("none");
});
