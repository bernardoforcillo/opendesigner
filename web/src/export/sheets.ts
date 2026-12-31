import { simpleNodes } from "@/export/region";
import { topLevelScreens } from "@/flow/screens";
import { rotatedAabb } from "@/canvas/transform";
import { unionBounds, type Bounds } from "@/canvas/geometry";
import { pointsPerUnit } from "@/store/docSettings";
import type { NodeLite, PageLite, SceneState } from "@/store/types";
import type { MessageKey } from "@/i18n";

/** One slide or page of a file: its nodes, the box they are in on the canvas, and the points of a unit there. */
export interface Sheet { /** The screen it is, or the page. */ id: string; name: string; nodes: NodeLite[]; x: number; y: number; width: number; height: number; points: number; screen?: boolean }

const middle = (n: NodeLite) => ({ x: n.x + n.width / 2, y: n.y + n.height / 2 });

// The screens as one reads them: row by row, and in a row from the left.
function inReadingOrder(screens: readonly NodeLite[]): NodeLite[] {
  const rows: { top: number; height: number; screens: NodeLite[] }[] = [];
  for (const s of [...screens].sort((a, b) => a.y - b.y)) {
    const row = rows.at(-1);
    if (row && s.y < row.top + row.height / 2) row.screens.push(s);
    else rows.push({ top: s.y, height: s.height, screens: [s] });
  }
  return rows.flatMap((r) => r.screens.sort((a, b) => a.x - b.x));
}

// What a page becomes in a file made of slides or sheets. One with a size is one. On a canvas without a size each screen is one, with what lies on it, and what is
// beside the screens (all of it, when there are none) goes together on a last one.
export function sheetsOf(scene: SceneState, page: PageLite, skipped: Set<MessageKey>): Sheet[] {
  const nodes = simpleNodes(scene, page.id, skipped), points = pointsPerUnit(page);
  if (points === 1) return [{ id: page.id, name: page.name, nodes, x: 0, y: 0, width: page.width!, height: page.height!, points }];
  const screens = inReadingOrder(topLevelScreens(scene, page.id).filter((s) => s.visible));
  const of = new Map<string, NodeLite[]>(screens.map((s) => [s.id, []]));
  const loose: NodeLite[] = [];
  for (const n of nodes) {
    let root = n.id;
    while (!of.has(root) && scene.nodes.has(root)) root = scene.nodes.get(root)!.parentId;
    const c = middle(n);
    const under = of.has(root) ? root : [...screens].reverse().find((s) => c.x >= s.x && c.x <= s.x + s.width && c.y >= s.y && c.y <= s.y + s.height)?.id;
    (under === undefined ? loose : of.get(under)!).push(n);
  }
  const sheets = screens.map((s): Sheet => ({ id: s.id, name: s.name || page.name, nodes: of.get(s.id)!, x: s.x, y: s.y, width: s.width, height: s.height, points, screen: true }));
  const b: Bounds | null = unionBounds(loose.map((n) => rotatedAabb(n, n.rotation)));
  if (b) sheets.push({ id: page.id, name: page.name, nodes: loose, x: b.x, y: b.y, width: Math.max(1, b.width), height: Math.max(1, b.height), points });
  return sheets;
}
