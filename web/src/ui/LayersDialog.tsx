import { useEffect, useRef } from "react";
import { NameField } from "@/shared/components/atoms/NameField";
import { useJustMade } from "@/shared/hooks/justMade";
import { useT } from "@/i18n";
import { ListDialog } from "@/shared/components/molecules/ListDialog";
import { useScene } from "@/store/store";
import { createLayerOps, deleteLayerOps, moveToLayerOps, updateLayerOps } from "@/tools/layers";
import { Button, IconButton } from "@/ui/ds";

// LAYERS (document menu): layers shared by all pages. Put objects on a layer, then hide or lock it — on every page at
// once — or keep it out of the print. Objects on no layer are unaffected. See docs/graphics-colour.md.

type Ops = Parameters<ReturnType<typeof useScene.getState>["endGesture"]>[0];
function run(ops: Ops) {
  if (ops.length === 0) return;
  const store = useScene.getState();
  store.beginGesture();
  store.endGesture(ops);
}

export function LayersDialog({ isOpen, onOpenChange }: { isOpen: boolean; onOpenChange: (open: boolean) => void }) {
  const { t, tn, tx } = useT();
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  const [justMade, setMade] = useJustMade();
  // A new layer goes at the end, which a long list has past its edge.
  const list = useRef<HTMLUListElement>(null);
  const many = scene?.layers?.length ?? 0, before = useRef(many);
  useEffect(() => {
    if (many > before.current) list.current?.lastElementChild?.scrollIntoView?.({ block: "nearest" });
    before.current = many;
  }, [many]);
  if (!scene || !isOpen) return null;
  const count = (id: string) => (isOpen ? [...scene.nodes.values()].filter((n) => n.layerId === id).length : 0);
  return (
    <ListDialog side title={t("Layers")} width={560} isOpen={isOpen} onOpenChange={onOpenChange}
      footer={<Button onPress={() => { const made = createLayerOps(scene); if (made) { run(made.ops); setMade(made.id); } }}>{t("New layer")}</Button>}>
      <p className="text-fg-subtle">{t("Layers are shared by all pages. Hide or lock one and everything on it follows, on every page.")}</p>
      {scene.layers.length === 0 && <p className="text-fg-subtle">{t("No layers yet.")}</p>}
      <ul ref={list} aria-label={t("Layers")} className="flex flex-col gap-1.5">
        {scene.layers.map((l) => (
          <li key={l.id} className="grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-1 rounded-md border border-line p-1.5">
            <NameField isNew={l.id === justMade} label={t("Name of {name}", { name: l.name })} name={l.name} onRename={(name) => run(updateLayerOps(scene, l.id, { name }))} />
            <div className="flex items-center gap-1">
              {selection.length > 0 && <Button onPress={() => run(moveToLayerOps(scene, selection, l.id))}>{t("Move selection here")}</Button>}
              <IconButton icon="trash" label={t("Delete {name}", { name: l.name })} onPress={() => run(deleteLayerOps(scene, l.id))} />
            </div>
            <div className="col-span-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
              {([["Hidden", "hidden"], ["Locked", "locked"], ["Don't print", "noPrint"]] as const).map(([label, key]) => (
                <label key={key} className="flex items-center gap-1">
                  <input type="checkbox" aria-label={t("{label}: {name}", { label: tx(label), name: l.name })} checked={l[key] === true} onChange={(e) => run(updateLayerOps(scene, l.id, { [key]: e.target.checked }))} /> {tx(label)}
                </label>
              ))}
              <span className="text-fg-subtle">{tn("{n} objects", count(l.id))}</span>
            </div>
          </li>
        ))}
      </ul>
    </ListDialog>
  );
}
