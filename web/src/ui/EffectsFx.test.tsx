import "@testing-library/jest-dom/vitest";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { act, render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { useScene } from "@/store/store";
import { emptyScene, type EffectLite, type NodeLite } from "@/store/types";
import { EffectsFxControls } from "@/ui/EffectsFxControls";
import { BLEND_LABELS, EffectsControls } from "@/ui/EffectsControls";
import { translate, useLanguage } from "@/i18n";
import { BLEND_MODES } from "@/store/types";
import { RAMP_DIRECTIONS, glassOps, noiseOps, progressiveOps, progressiveTargetOps, rampDirectionOf, textureOps } from "@/ui/effectFxOps";

class FakeSync {
  submit(op: Op) {
    useScene.getState().applyPending(op);
    useScene.getState().apply(op);
  }
}

const rect = (effects?: EffectLite[]): NodeLite => ({
  id: "a", parentId: "page1", orderKey: "a", name: "a", visible: true, opacity: 1,
  x: 0, y: 0, width: 100, height: 100, rotation: 0, fills: [{ r: 1, g: 0, b: 0, a: 1 }], strokes: [],
  kind: "rect", cornerRadius: 0, clipsContent: false, ...(effects ? { effects } : {}),
});

const fx = () => useScene.getState().scene!.nodes.at("a").effects ?? [];
const lookup = (id: string) => useScene.getState().scene?.nodes.at(id);
const run = (build: (ids: readonly string[]) => Op[]) => {
  const store = useScene.getState();
  const ops = build(store.selection);
  if (ops.length === 0) return;
  store.beginGesture();
  store.endGesture(ops);
};

function install(effects?: EffectLite[]) {
  const scene = emptyScene("doc-1", "Untitled");
  scene.nodes = scene.nodes.set("a", rect(effects));
  useScene.getState().setScene(scene);
  useScene.setState({ camera: { x: 0, y: 0, zoom: 1 }, selection: ["a"], marquee: null, gesture: null, editingNodeId: null });
  useScene.getState().setSync(new FakeSync());
}

beforeEach(() => install());
afterEach(cleanup);

describe("effectFxOps", () => {
  it("turns a progressive blur on with the default ramp, edits it and moves it between targets", () => {
    run((ids) => progressiveOps(ids, lookup, false, { enabled: true }));
    expect(fx()).toEqual([{ kind: "progressiveBlur", startRadius: 0, endRadius: 16, x1: 0.5, y1: 0, x2: 0.5, y2: 1, background: false }]);
    run((ids) => progressiveOps(ids, lookup, false, { endRadius: 30, ...RAMP_DIRECTIONS.right }));
    expect(fx()[0]).toMatchObject({ endRadius: 30, x1: 0, y1: 0.5, x2: 1, y2: 0.5 });
    run((ids) => progressiveTargetOps(ids, lookup, "background"));
    expect(fx()[0]).toMatchObject({ background: true, endRadius: 30 });
    run((ids) => progressiveTargetOps(ids, lookup, "none"));
    expect(fx()).toEqual([]);
    expect(rampDirectionOf({ kind: "progressiveBlur", startRadius: 0, endRadius: 1, ...RAMP_DIRECTIONS.up, background: false })).toBe("up");
  });

  it("clamps values and keeps the other effects", () => {
    install([{ kind: "layerBlur", radius: 4 }]);
    run((ids) => noiseOps(ids, lookup, { mode: "multi", density: 3, opacity: -1, size: -2 }));
    expect(fx()[0]).toEqual({ kind: "layerBlur", radius: 4 });
    expect(fx()[1]).toMatchObject({ kind: "noise", mode: "multi", density: 1, opacity: 0, size: 0 });
    run((ids) => textureOps(ids, lookup, { intensity: 9 }));
    run((ids) => glassOps(ids, lookup, { light: 9, frost: -3 }));
    expect(fx().map((e) => e.kind)).toEqual(["layerBlur", "noise", "texture", "glass"]);
    expect(fx()[2]).toMatchObject({ intensity: 1 });
    expect(fx()[3]).toMatchObject({ light: 1, frost: 0 });
    run((ids) => noiseOps(ids, lookup, { enabled: false }));
    expect(fx().map((e) => e.kind)).toEqual(["layerBlur", "texture", "glass"]);
  });

  it("writes nothing when nothing changes", () => {
    expect(noiseOps(["a"], lookup, { enabled: false })).toEqual([]);
    run((ids) => glassOps(ids, lookup, { enabled: true }));
    expect(glassOps(["a"], lookup, { enabled: true })).toEqual([]);
  });
});

describe("EffectsFxControls", () => {
  it("picks a progressive blur target, direction and radii, one undo step each", () => {
    render(<EffectsFxControls run={run} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Progressive blur" }), { target: { value: "background" } });
    expect(fx()[0]).toMatchObject({ kind: "progressiveBlur", background: true });
    fireEvent.change(screen.getByRole("combobox", { name: "Blur direction" }), { target: { value: "left" } });
    expect(fx()[0]).toMatchObject({ x1: 1, x2: 0 });
    expect(useScene.getState().undoStack).toHaveLength(2);
    useScene.getState().undo();
    expect(fx()[0]).toMatchObject({ x1: 0.5, x2: 0.5 });
  });

  it("adds noise of a mode, shows the duo colours only for duo, and removes it", () => {
    render(<EffectsFxControls run={run} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Noise" }), { target: { value: "duo" } });
    expect(fx()[0]).toMatchObject({ kind: "noise", mode: "duo" });
    expect(screen.getByLabelText("Noise color 2")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "Noise" }), { target: { value: "mono" } });
    expect(fx()[0]).toMatchObject({ mode: "mono" });
    expect(screen.queryByLabelText("Noise color 2")).toBeNull();
    fireEvent.change(screen.getByRole("combobox", { name: "Noise" }), { target: { value: "" } });
    expect(fx()).toEqual([]);
  });

  it("toggles texture and glass", () => {
    render(<EffectsFxControls run={run} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Texture" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Glass" }));
    expect(fx().map((e) => e.kind)).toEqual(["texture", "glass"]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Glass" }));
    expect(fx().map((e) => e.kind)).toEqual(["texture"]);
  });
});

describe("Effects in another language", () => {
  afterEach(() => { act(() => { useLanguage.getState().set("system"); }); });

  it("every blend mode has a catalog name, and Screen's is not the app screen's", () => {
    expect(BLEND_MODES.filter((m) => !BLEND_LABELS[m])).toEqual([]);
    // "Screen" is the catalog's word for an app screen, so the mode's key carries a context.
    expect(BLEND_LABELS.screen).toBe("Screen|blend mode");
    expect(translate("en", BLEND_LABELS.screen)).toBe("Screen");
    expect(translate("it", BLEND_LABELS.screen)).toBe("Scolora");
    expect(translate("it", "Screen")).toBe("Schermata");
  });

  it("Italian: shadows, blend modes, progressive blur, noise, texture and glass", () => {
    install([
      { kind: "dropShadow", color: { r: 0, g: 0, b: 0, a: 0.25 }, offsetX: 0, offsetY: 4, blur: 8 },
      { kind: "innerShadow", color: { r: 0, g: 0, b: 0, a: 0.25 }, offsetX: 0, offsetY: 1, blur: 2 },
    ]);
    run((ids) => progressiveOps(ids, lookup, false, { enabled: true }));
    run((ids) => noiseOps(ids, lookup, { mode: "duo" }));
    run((ids) => glassOps(ids, lookup, { enabled: true }));
    act(() => { useLanguage.getState().set("it"); });
    render(<EffectsControls run={run} />);
    expect(screen.getByText("Effetti")).toBeInTheDocument();
    expect(screen.getByText("Ombra esterna")).toBeInTheDocument();
    expect(screen.getByText("Ombra interna")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "+ Interna" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Aggiungi ombra" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Rimuovi l’ombra 2" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Sfocatura del livello" })).toBeInTheDocument();

    const blend = screen.getByRole("combobox", { name: "Metodo di fusione" }) as HTMLSelectElement;
    expect([...blend.options].slice(0, 4).map((o) => o.textContent)).toEqual(["Normale", "Moltiplica", "Scolora", "Sovrapponi"]);
    // The values on the wire do not change with the language.
    expect([...blend.options].slice(0, 4).map((o) => o.value)).toEqual(["", "multiply", "screen", "overlay"]);

    const ramp = screen.getByRole("combobox", { name: "Sfocatura progressiva" });
    expect(within(ramp).getByRole("option", { name: "Sfocatura progressiva del livello" })).toBeInTheDocument();
    expect(within(screen.getByRole("combobox", { name: "Direzione della sfocatura" })).getByRole("option", { name: "Dall’alto in basso" })).toBeInTheDocument();
    expect(within(screen.getByRole("combobox", { name: "Rumore" })).getByRole("option", { name: "Rumore duo" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Opacità del rumore" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Colore del rumore 2" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Texture" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Vetro" })).toBeChecked();
    expect(screen.getByRole("textbox", { name: "Angolo della luce" })).toBeInTheDocument();
  });

  it("follows a language switch while it is open", () => {
    render(<EffectsFxControls run={run} />);
    expect(screen.getByRole("combobox", { name: "Noise" })).toBeInTheDocument();
    act(() => { useLanguage.getState().set("it"); });
    expect(screen.getByRole("combobox", { name: "Rumore" })).toBeInTheDocument();
  });
});

describe("More effects", () => {
  const more = () => screen.getByText("More effects").closest("details")!;

  it("keeps the rarer effects closed under a shadow, and open when one of them is in use", () => {
    install([{ kind: "dropShadow", color: { r: 0, g: 0, b: 0, a: 0.25 }, offsetX: 0, offsetY: 4, blur: 8 }]);
    render(<EffectsControls run={run} />);
    expect(more().open).toBe(false);
    act(() => run((ids) => glassOps(ids, lookup, { enabled: true })));
    expect(more().open).toBe(true);
  });
});
