import { panelShows } from "@/verticals";
import { verticalOf } from "@/store/docSettings";
import { useScene } from "@/store/store";
import { useT } from "@/i18n";
import { applyObjectStyleOps, createObjectStyleOps, redefineObjectStyleOps, stylable } from "@/tools/objectStyles";
import { layerOf, moveToLayerOps } from "@/tools/layers";
import { backgroundOps, effectivePpi, fitImageOps, makeBackground, pointsAt, ppiStatus, replaceImage } from "@/tools/imageLinks";
import { Button, IconButton, cls } from "@/ui/ds";

// CONTROLS of the properties panel for shared looks and links:
//  - Object style: apply a shared look to the selection, make one from it, redefine it;
//  - Layer: put the selection on a layer shared by all pages;
//  - Link (image): the file it came from, its effective resolution, fitting, relinking.
// The dialogs for managing them all are in the document menu (Object styles…, Layers…, Links…).

type Ops = Parameters<ReturnType<typeof useScene.getState>["endGesture"]>[0];
function run(ops: Ops) {
  if (ops.length === 0) return;
  const store = useScene.getState();
  store.beginGesture();
  store.endGesture(ops);
}

const MIXED = "__mixed";

const Box = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="flex flex-col gap-1.5 border-b border-line px-3 py-2.5">
    <h3 className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-fg-subtle">{title}</h3>
    {children}
  </section>
);

export function ObjectStyleControls() {
  const { t } = useT();
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  if (!scene || selection.length === 0) return null;
  const nodes = selection.map((id) => scene.nodes.get(id));
  if (!nodes.every(stylable)) return null;
  const ids = nodes.map((n) => n!.objectStyleId ?? "");
  const value = ids.every((v) => v === ids[0]) ? ids[0] : MIXED;
  const styles = Object.values(scene.objectStyles).sort((a, b) => a.name.localeCompare(b.name));
  const single = nodes.length === 1 ? nodes[0]! : null;
  if (styles.length === 0 && !single) return null;
  // Offered where pages are laid out; elsewhere only once the document has object styles.
  if (styles.length === 0 && !panelShows(verticalOf(scene), "object-style")) return null;
  const newStyle = single && !single.objectStyleId ? () => {
    const made = createObjectStyleOps(scene, single.id, t("Object style {n}", { n: styles.length + 1 }));
    if (made) run(made.ops);
  } : null;
  return (
    <Box title={t("Object style")}>
      {/* As for text: the menu once there is a style to choose, and a + beside it to make one from this. */}
      {(styles.length > 0 || value !== "") && (
        <div className="flex items-center gap-1">
          <select aria-label={t("Object style")} className={`${cls.select} min-w-0 flex-1`} value={value}
            onChange={(e) => run(applyObjectStyleOps(scene, selection, e.target.value === "" ? null : e.target.value))}>
            {value === MIXED && <option value={MIXED} disabled>{t("Mixed")}</option>}
            <option value="">{t("No object style")}</option>
            {styles.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
          {newStyle && <IconButton icon="plus" label="New style from this" onPress={newStyle} />}
        </div>
      )}
      {styles.length === 0 && newStyle && <Button className="self-start" onPress={newStyle}>New style from this</Button>}
      {single?.objectStyleId && scene.objectStyles[single.objectStyleId] && (
        <Button className="self-start" onPress={() => run(redefineObjectStyleOps(scene, single.objectStyleId!, single.id))}>Redefine style</Button>
      )}
    </Box>
  );
}

export function LayerControls() {
  const { t } = useT();
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  if (!scene || selection.length === 0 || scene.layers.length === 0) return null;
  const cur = layerOf(scene, selection);
  return (
    <Box title={t("Layer")}>
      <select aria-label={t("Layer")} className={cls.select} value={cur === undefined ? MIXED : (cur ?? "")}
        onChange={(e) => run(moveToLayerOps(scene, selection, e.target.value === "" ? null : e.target.value))}>
        {cur === undefined && <option value={MIXED} disabled>{t("Mixed")}</option>}
        <option value="">{t("No layer")}</option>
        {scene.layers.map((l) => <option key={l.id} value={l.id}>{l.hidden ? t("{name} (hidden)", { name: l.name }) : l.locked ? t("{name} (locked)", { name: l.name }) : l.name}</option>)}
      </select>
    </Box>
  );
}

export function ImageLinkControls() {
  const { t } = useT();
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  if (!scene || selection.length !== 1) return null;
  const n = scene.nodes.get(selection[0]);
  if (!n || n.kind !== "image") return null;
  const points = pointsAt(scene, n.id);
  const ppi = effectivePpi(n, points);
  // A picture on a screen is not printed: no resolution to read there, nor a size for the press.
  const printed = points === 1;
  const status = printed ? ppiStatus(ppi) : "ok";
  const known = (n.image?.pixelWidth ?? 0) > 0;
  const stretched = known && Math.abs((n.width * n.image!.pixelHeight!) / n.image!.pixelWidth! - n.height) > 0.5;
  // Each only where it does something: a picture as large as its pixels is for a screen, 300 ppi is for paper.
  const fit = (to: "proportions" | "actual" | "print", label: string) => fitImageOps(scene, selection, to).length > 0 && (
    <Button onPress={() => run(fitImageOps(scene, selection, to))}>{label}</Button>
  );
  return (
    <Box title={t("Image file")}>
      {/* A layer is born with its file's name: the panel's title has just said it. */}
      {n.image?.originalName !== n.name && <p className="truncate text-[12px]" title={n.image?.originalName}>{n.image?.originalName || t("Unknown file")}</p>}
      <p className="text-[12px] text-fg-subtle">
        {known ? `${n.image!.pixelWidth} × ${n.image!.pixelHeight} px` : t("Size in pixels unknown")}
        {printed && ppi !== null ? ` · ${Math.round(ppi)} ppi` : ""}
      </p>
      {status === "low" && <p role="status" className="text-[12px] text-danger">{t("Low resolution for print: under 150 ppi at this size.")}</p>}
      <div className="flex flex-col gap-1.5">
        {/* Another picture in the same place: what one comes here for, so first and in the words anyone would use. */}
        <Button onPress={() => replaceImage(n.id)}>{t("Replace…")}</Button>
        {backgroundOps(scene, n.id).length > 0 && <Button onPress={() => makeBackground(n.id)}>{t("Use as background")}</Button>}
        {stretched && fit("proportions", "Original proportions")}
        {printed ? fit("print", "Print size (300 ppi)") : fit("actual", "Actual size")}
      </div>
    </Box>
  );
}
