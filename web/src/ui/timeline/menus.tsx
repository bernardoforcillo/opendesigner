import { Autocomplete, Button as RacButton, Header, Input, Menu, MenuItem, MenuSection, MenuTrigger, Popover, SearchField, Separator, SubmenuTrigger, useFilter, type Key } from "react-aria-components";
import { cls, Icon } from "@/ui/ds";
import { AnimIcon } from "@/ui/ds/anim-parts";
import { useScene } from "@/store/store";
import { useTimeline, addPropertyTracks, applyPreset } from "@/animation/timelineStore";
import { findTrack, fxPropsFor, isOutsideClip, propLabel, propsFor } from "@/animation/timelineLogic";
import { fxLayerProp, parseFxProp } from "@/animation/fx/props";
import { FX_CATALOG } from "@/animation/fx/catalog";
import { fxDef, hasFx } from "@/animation/fx/library";
import { useEffectText } from "@/ui/timeline/EffectTextDialog";
import { PRESETS } from "@/animation/presets";
import { useT } from "@/i18n";

// THE TWO MENUS that bring a layer into an animation: "+ Property" (one
// track at a time, on what is selected) and "Animate with a preset" (a ready-made
// clip). They appear as compact buttons in the timeline's header.
//
// The built-in property names and the presets are catalog keys, translated at render (`tx`). Of the EffectCraft
// catalog, the categories and the parameter labels many effects share are translated (animation/fx/labels.ts);
// the effect names stay as that library writes them.

const TRIGGER =
  "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-surface-2 px-2 text-[12px] font-medium text-fg outline-none " +
  "border border-line transition-colors hover:bg-surface-3 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40 " +
  "data-[focus-visible]:shadow-[var(--ring)]";
const POPOVER = "z-50 min-w-[190px] overflow-y-auto rounded-xl glass p-1 text-[13px] text-fg";
const ITEM =
  "flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 outline-none data-[focused]:bg-surface-3 data-[hovered]:bg-surface-3 " +
  "data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40";

function OutsideNote() {
  const { t } = useT();
  return (
    <p className="max-w-[220px] px-2 py-1.5 text-[12px] leading-snug text-warn">
      {t("The layer is outside the clip's target: choose another target or another clip.")}
    </p>
  );
}

/** "+ Property": the animatable properties of the selected node. */
export function AddPropertyMenu() {
  const { t, tx } = useT();
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  const clipId = useTimeline((s) => s.clipId);
  const nodes = scene ? selection.map((id) => scene.nodes.get(id)).filter((n) => !!n) : [];
  const node = nodes[0];
  const clip = scene && clipId ? scene.clips[clipId] : undefined;
  const outside = !!(scene && node && clip && isOutsideClip(scene, clip, selection));
  const props: string[] = node ? [...propsFor(node)] : [];
  // The other parameters of the effects this node already has in the clip.
  if (node && clip) {
    const active = new Set(clip.tracks.filter((t) => t.nodeId === node.id).map((t) => parseFxProp(t.prop)?.effect).filter((e): e is string => !!e));
    for (const id of active) props.push(...fxPropsFor(id));
  }

  return (
    <MenuTrigger>
      <RacButton
        aria-label={t("Add property")}
        isDisabled={!node}
        className={TRIGGER}
      >
        <Icon name="plus" size={12} />
        {t("Property")}
      </RacButton>
      <Popover placement="bottom start" offset={6} className={POPOVER}>
        {outside && <OutsideNote />}
        <Menu
          aria-label={t("Property to animate")}
          className="outline-none"
          onAction={(k) => scene && addPropertyTracks(scene, selection, String(k))}
        >
          {props.map((p) => {
            const have = !!(clip && node && findTrack(clip, node.id, p) >= 0);
            return (
              <MenuItem key={p} id={p} isDisabled={outside || have} textValue={propLabel(p, undefined, tx)} className={ITEM}>
                <AnimIcon name="diamond" size={11} className="text-fg-subtle" />
                {propLabel(p, undefined, tx)}
                {have && <span className="ml-auto text-[11px] text-fg-subtle">{t("already animated")}</span>}
              </MenuItem>
            );
          })}
        </Menu>
      </Popover>
    </MenuTrigger>
  );
}

/** "Animate with a preset": ready-made clips for the selected node. */
export function PresetMenu() {
  const { t, tx } = useT();
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  const node = scene && selection.length > 0 ? scene.nodes.get(selection[0]) : undefined;

  return (
    <MenuTrigger>
      <RacButton aria-label={t("Animate with a preset")} isDisabled={!node} className={TRIGGER}>
        <AnimIcon name="wand" size={13} />
        {t("Preset")}
      </RacButton>
      <Popover placement="bottom start" offset={6} className={POPOVER}>
        <Menu
          aria-label={t("Animation presets")}
          className="outline-none"
          onAction={(k) => scene && node && applyPreset(scene, node.id, k as (typeof PRESETS)[number]["id"])}
        >
          {PRESETS.map((p) => (
            <MenuItem key={p.id} id={p.id} isDisabled={!node || !p.applicable(node)} textValue={tx(p.label)} className={ITEM}>
              <span className="flex flex-col">
                <span>{tx(p.label)}</span>
                <span className="text-[11px] text-fg-subtle">{tx(p.hint)}</span>
              </span>
            </MenuItem>
          ))}
        </Menu>
        <Separator className="mx-1 my-1 border-t border-line" />
        <p className="px-2 py-1 text-[11px] text-fg-subtle">{t("Creates a new clip on the selected layer.")}</p>
      </Popover>
    </MenuTrigger>
  );
}

// What most people look for comes first; the plumbing of a compositing program after it, in the catalog's own order.
const COMMON = ["Blur & Sharpen", "Color Correction", "Stylize", "Distort", "Generate", "Perspective", "Noise & Grain", "Simulation", "Transition", "Text"];
const CATEGORIES = [...new Set([...COMMON, ...FX_CATALOG.map((e) => e.category).filter((c) => c !== "Obsolete"), "Obsolete"])];

/** "+ Effect": the EffectCraft effects, by category; the ones OpenDesigner can draw first. */
export function AddEffectMenu() {
  const { t, tx } = useT();
  const { contains } = useFilter({ sensitivity: "base" });
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  const node = scene && selection.length > 0 ? scene.nodes.get(selection[0]) : undefined;
  const clip = useTimeline((s) => (s.clipId ? scene?.clips[s.clipId] : undefined));
  const outside = !!(scene && node && clip && isOutsideClip(scene, clip, selection));
  // the layers an effect can use as its second layer: every other node, in document order, named
  const layers = scene && node
    ? [...scene.nodes.values()].filter((n) => n.id !== node.id && n.kind !== "unknown").map((n) => ({ id: n.id, name: n.name.trim() !== "" ? n.name : n.kind })).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 80)
    : [];

  // Given to the list and to each submenu of layers: a submenu does not pass its choice up to the menu it opens from.
  const add = (k: Key) => {
    // "layer:<effect>:<node>" / "layer2:<effect>:<node>" is a layer picked for an effect that uses one or two, otherwise "<effect>"
    const raw = String(k);
    const m = /^(layer2?):([^:]+):(.+)$/.exec(raw);
    const def = fxDef(m ? m[2] : raw);
    if (!scene || !def) return;
    // an effect with text asks for it first (the layer it was picked with, if any, is kept for when the text is typed)
    if (def.strings) { useEffectText.getState().open({ effectId: def.id, mode: "add", layerId: m?.[1] === "layer" ? m[3] : undefined }); return; }
    const first = `fx.${def.id}.${def.params[0].id}`;
    addPropertyTracks(scene, selection, m ? [fxLayerProp(def.id, m[3], m[1] === "layer2" ? 2 : 1), first] : first);
  };

  return (
    <MenuTrigger>
      <RacButton aria-label={t("Add effect")} isDisabled={!node} className={TRIGGER}>
        <AnimIcon name="sliders" size={13} />
        {t("Effect")}
      </RacButton>
      <Popover placement="bottom start" offset={6} className={POPOVER}>
        {/* Some three hundred of them: found by name, or by the name of their category, every word wherever it is.
            The list keeps its height: a shorter one would jump to the other side of the button while typing. */}
        {outside ? <OutsideNote /> : <Autocomplete filter={(text, query) => query.trim().split(/\s+/).every((w) => contains(text, w))}>
        <SearchField aria-label={t("Search effects")} autoFocus className="p-1">
          <Input placeholder={t("Search effects")} className={`${cls.input} w-full [&::-webkit-search-cancel-button]:hidden`} />
        </SearchField>
        <Menu
          renderEmptyState={() => <p className="px-2 py-1.5 text-fg-subtle">{t("No effect with that name.")}</p>}
          aria-label={t("Effect to add")}
          className="h-[300px] overflow-y-auto outline-none"
          onAction={add}
        >
          {CATEGORIES.map((cat) => {
            const items = FX_CATALOG.filter((e) => e.category === cat);
            const ready = items.filter((e) => hasFx(e.id));
            if (ready.length === 0) return null;
            return (
              <MenuSection key={cat}>
                <Header className="px-2 pb-0.5 pt-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-fg-subtle">{tx(cat)}</Header>
                {ready.map((e) =>
                  fxDef(e.id)?.needsLayer || fxDef(e.id)?.layerOptional ? (
                    [...(fxDef(e.id)?.layerOptional ? [0] : []), 1, ...(fxDef(e.id)?.needsLayer === 2 ? [2] : [])].map((slot) => slot === 0 ? (
                      <MenuItem key={`${e.id}:plain`} id={e.id} textValue={`${e.name} ${tx(cat)}`} className={ITEM}>{e.name}</MenuItem>
                    ) : (
                      <SubmenuTrigger key={`${e.id}:${slot}`}>
                        <MenuItem id={`${e.id}:${slot}`} textValue={`${e.name} ${tx(cat)}`} className={ITEM}>
                          {e.name}
                          <span className="ml-auto text-[11px] text-fg-subtle">{fxDef(e.id)?.needsLayer === 2 ? (slot === 1 ? t("inner layer ›") : t("outer layer ›")) : fxDef(e.id)?.layerOptional ? t("on a layer ›") : t("layer ›")}</span>
                        </MenuItem>
                        <Popover className={POPOVER} offset={4}>
                          <Menu aria-label={t("Layer for {name}", { name: e.name })} onAction={add} className="max-h-[300px] overflow-y-auto outline-none">
                            {layers.length === 0 && <MenuItem id="none" isDisabled textValue={t("No other layers")} className={ITEM}>{t("No other layers")}</MenuItem>}
                            {layers.map((l) => (
                              <MenuItem key={l.id} id={`${slot === 2 ? "layer2" : "layer"}:${e.id}:${l.id}`} textValue={l.name} className={ITEM}>{l.name}</MenuItem>
                            ))}
                          </Menu>
                        </Popover>
                      </SubmenuTrigger>
                    ))
                  ) : (
                    <MenuItem key={e.id} id={e.id} textValue={`${e.name} ${tx(cat)}`} className={ITEM}>{e.name}</MenuItem>
                  ),
                )}
              </MenuSection>
            );
          })}
        </Menu>
        </Autocomplete>}
        <Separator className="mx-1 my-1 border-t border-line" />
        <p className="max-w-[240px] px-2 py-1 text-[11px] leading-snug text-fg-subtle">
          {t("Effects are seen in the editor only, not in the prototype or in what you export. Add more parameters with + Property.")}
        </p>
      </Popover>
    </MenuTrigger>
  );
}
