import { hexFill, type IdGen } from "@/templates/builder";
import { Pager, type PublishingBuilt } from "@/templates/publishing";

// THE DESIGN TEMPLATES: a poster on a real sheet, social posts and a brand sheet on the open canvas. Like the
// publishing ones they are plain data (see publishing.ts for the shape).

const SANS = "Inter, sans-serif";
const SERIF = "Georgia, serif";

// ---------------------------------------------------------------------------------------------------
// POSTER -- A3 portrait with bleed: big type and a few shapes.
// ---------------------------------------------------------------------------------------------------
export function buildPoster(pageId: string, newId: IdGen): PublishingBuilt {
  const W = 842, H = 1191;
  const p = new Pager(pageId, newId);
  const page = p.page({ name: "Poster", width: W, height: H, bleed: 9, marginTop: 48, marginBottom: 48, marginLeft: 48, marginRight: 48 });

  p.ground(page, "#f4ecdd", "Background");
  const sun = p.b.add({ id: newId(), parentId: page.id, name: "Circle", kind: "ellipse", x: 120, y: 300, width: 600, height: 600, fills: [hexFill("#e8553d")] });
  void sun;
  p.rect(page, 48, 960, W - 96, 6, "#1d1d1b", "Rule");
  p.text(page, "OPEN\nAIR", 48, 48, W - 96, 460, { family: SANS, size: 190, weight: "700", color: "#1d1d1b", name: "Headline", lineHeight: 0.92, letterSpacing: -6 });
  p.text(page, "A day of music, food and ideas", 48, 990, 520, 60, { family: SERIF, size: 30, weight: "700", color: "#1d1d1b", name: "Subtitle", lineHeight: 1.15 });
  p.text(page, "SAT 14 JUNE · 12:00\nRIVERSIDE PARK", 48, 1090, 400, 50, { family: SANS, size: 16, weight: "600", color: "#1d1d1b", name: "Details", letterSpacing: 2, lineHeight: 1.5 });
  p.text(page, "opendesigner.example", 534, 1108, 260, 24, { family: SANS, size: 14, weight: "500", color: "#1d1d1b", align: "right", name: "Web" });

  return { nodes: p.b.nodes, flows: [], transitions: [], pages: p.pages, textStyles: [], settings: { vertical: "design" } };
}

// ---------------------------------------------------------------------------------------------------
// SOCIAL POSTS -- one announcement in the three shapes it is posted in, side by side: a file each on export.
// ---------------------------------------------------------------------------------------------------
export function buildSocialPosts(pageId: string, newId: IdGen): PublishingBuilt {
  const p = new Pager(pageId, newId);
  const page = p.page({ name: "Posts" });
  const INK = "#12372a", CREAM = "#fbf3e4", ORANGE = "#f2784b", W = 1080, M = 84, GAP = 120;
  ([["Square post", 1080], ["Portrait post", 1350], ["Social story", 1920]] as const).forEach(([name, H], i) => {
    const frame = p.b.add({ id: newId(), parentId: page.id, name, kind: "frame", clipsContent: true, x: i * (W + GAP), y: 0, width: W, height: H, fills: [hexFill(CREAM)] });
    const on = { ...page, id: frame.id };
    // A story has the app's own buttons over its first and last stretch: nothing to read goes there.
    const edge = name === "Social story" ? 260 : M;
    const sun = 720;
    p.b.add({ id: newId(), parentId: frame.id, name: "Circle", kind: "ellipse", x: W - sun * 0.72, y: H - sun * (name === "Social story" ? 1.35 : 0.78), width: sun, height: sun, fills: [hexFill(ORANGE)] });
    p.text(on, "NEW IN STORE", M, edge, 600, 40, { family: SANS, size: 32, weight: "700", color: "#b23f17", name: "Label", letterSpacing: 4, lineHeight: 1.2 });
    p.text(on, "Summer\nstarts here", M, edge + 64, W - 2 * M, 320, { family: SANS, size: 148, weight: "700", color: INK, name: "Title", letterSpacing: -5, lineHeight: 1.05 });
    p.text(on, "Saturday 14 June\nfrom 10 to 19", M, H - edge - 100, 460, 100, { family: SANS, size: 40, weight: "600", color: INK, name: "Details", lineHeight: 1.25 });
  });
  return { nodes: p.b.nodes, flows: [], transitions: [], pages: p.pages, textStyles: [], settings: { vertical: "design" } };
}

// ---------------------------------------------------------------------------------------------------
// BRAND SHEET -- a white ground on the open canvas: logo mark, palette and type specimen.
// ---------------------------------------------------------------------------------------------------
export function buildBrandSheet(pageId: string, newId: IdGen): PublishingBuilt {
  const p = new Pager(pageId, newId);
  const page = p.page({ name: "Brand sheet" });

  // Its own white ground: on the bare canvas the dark theme shows through, and the near-black title was not there.
  p.rect(page, -64, -64, 892, 700, "#ffffff", "Background");

  p.text(page, "Brand", 0, 0, 480, 64, { family: SANS, size: 56, weight: "700", color: "#111827", name: "Title", letterSpacing: -1.5 });
  p.text(page, "Logo, palette and type in one place.", 0, 76, 480, 24, { family: SANS, size: 16, color: "#6b7280", name: "Subtitle" });

  // Logo mark: a square and a circle.
  p.rect(page, 0, 150, 120, 120, "#2563eb", "Logo square");
  p.b.add({ id: newId(), parentId: page.id, name: "Logo circle", kind: "ellipse", x: 60, y: 210, width: 120, height: 120, fills: [hexFill("#f59e0b")] });

  // Palette.
  const palette: [string, string][] = [["Ink", "#111827"], ["Blue", "#2563eb"], ["Amber", "#f59e0b"], ["Mint", "#10b981"], ["Cloud", "#e5e7eb"]];
  p.text(page, "Palette", 260, 150, 200, 20, { family: SANS, size: 12, weight: "700", color: "#6b7280", name: "Palette label", letterSpacing: 2 });
  palette.forEach(([name, hex], i) => {
    const x = 260 + i * 104;
    p.b.add({ id: newId(), parentId: page.id, name: `Swatch ${name}`, kind: "rect", cornerRadius: 12, x, y: 180, width: 88, height: 88, fills: [hexFill(hex)] });
    p.text(page, name, x, 276, 88, 18, { family: SANS, size: 13, weight: "600", color: "#111827", name: `${name} label` });
    p.text(page, hex.toUpperCase(), x, 296, 88, 16, { family: SANS, size: 11, color: "#6b7280", name: `${name} value` });
  });

  // Type specimen.
  p.text(page, "Type", 0, 380, 200, 20, { family: SANS, size: 12, weight: "700", color: "#6b7280", name: "Type label", letterSpacing: 2 });
  p.text(page, "Aa", 0, 410, 220, 130, { family: SANS, size: 120, weight: "700", color: "#111827", name: "Sans specimen", lineHeight: 1 });
  p.text(page, "Aa", 260, 410, 220, 130, { family: SERIF, size: 120, weight: "700", color: "#111827", name: "Serif specimen", lineHeight: 1 });
  p.text(page, "Inter — headings and interface", 0, 552, 240, 20, { family: SANS, size: 13, color: "#6b7280", name: "Sans caption" });
  p.text(page, "Georgia — long reading", 260, 552, 240, 20, { family: SANS, size: 13, color: "#6b7280", name: "Serif caption" });

  return { nodes: p.b.nodes, flows: [], transitions: [], pages: p.pages, textStyles: [], settings: { vertical: "design" } };
}
