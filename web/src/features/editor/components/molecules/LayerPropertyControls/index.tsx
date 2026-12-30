import { useT, type MessageKey } from "@/i18n";
import { useScene } from "@/store/store";
import { componentAround, layerPropertyTypes, propertyOfLayer, toggleLayerPropertyOps, type LayerPropertyType } from "@/tools/layerProperty";
import { layerDisplayName } from "@features/editor/components/organisms/LayersPanel";
import { Section } from "@/ui/ds";

const LABEL: Record<LayerPropertyType, MessageKey> = { text: "Text", swap: "Instance swap", boolean: "Show / hide" };

/** A layer inside a main component: what the instances can change of it, one switch each. */
export function LayerPropertyControls() {
  const { t, tx } = useT();
  const scene = useScene((s) => s.scene);
  const only = useScene((s) => (s.selection.length === 1 ? s.selection[0] : undefined));
  const node = scene && only ? scene.nodes.get(only) : undefined;
  const id = scene && node ? componentAround(scene, node) : null;
  if (!scene || !node || !id) return null;

  const toggle = (type: LayerPropertyType) => {
    const layer = layerDisplayName(node).slice(0, 60);
    const ops = toggleLayerPropertyOps(scene, id, node, type, type === "boolean" ? t("Show {name}", { name: layer }) : layer);
    if (ops.length === 0) return;
    const store = useScene.getState();
    store.beginGesture();
    store.endGesture(ops);
  };

  return (
    <Section title="Component">
      <div role="group" aria-label={t("Instances can change")} className="flex flex-col gap-1.5">
        <span className="text-[12px] text-fg-muted">{t("Instances can change")}</span>
        {layerPropertyTypes(node).map((type) => {
          const on = propertyOfLayer(scene, id, node, type);
          return (
            <label key={type} className="flex items-center gap-2 text-[12px]">
              <input type="checkbox" checked={!!on} onChange={() => toggle(type)} />
              <span className="shrink-0">{tx(LABEL[type])}</span>
              {on && <span className="min-w-0 truncate text-fg-subtle" title={on.name}>{on.name}</span>}
            </label>
          );
        })}
      </div>
    </Section>
  );
}
