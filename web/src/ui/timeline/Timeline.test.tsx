import { isOutsideClip } from "@/animation/timelineLogic";
import "@testing-library/jest-dom/vitest";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TimelinePanel } from "@/ui/timeline/TimelinePanel";
import { ClipSettings } from "@/ui/timeline/ClipSettings";
import { useLanguage } from "@/i18n";
import { LABEL_W } from "@/ui/timeline/TrackArea";
import { useScene } from "@/store/store";
import { useRenderer } from "@/store/rendererChoice";
import { useAccess } from "@/rpc/access";
import { addPropertyTracks, useTimeline } from "@/animation/timelineStore";
import { baseScene } from "@/flow/testSupport";
import { fxLayerProp } from "@/animation/fx/props";
import type { ClipLite, SceneState } from "@/store/types";

// The timeline pieces under jsdom: what it shows, what it writes (one op per gesture),
// the keyboard inside the panel. Drawing on the canvas and real dragging
// are in the renderer / logic tests and in the browser verification.

// jsdom does not measure: the timeline falls back to 720 px of width, so the lane is (720 - labels - margins 16+28) px for the whole duration
const PPM = (720 - LABEL_W - 16 - 28) / 1000;

const clip = (over: Partial<ClipLite> = {}): ClipLite => ({
  id: "k", name: "Entrance", duration: 1000, trigger: "enter", delay: 0, repeat: 0, yoyo: false, targetId: "A",
  tracks: [
    { nodeId: "btn", prop: "opacity", keyframes: [{ time: 0, value: 0, easing: "" }, { time: 500, value: 1, easing: "easeOut" }] },
    { nodeId: "btn", prop: "x", keyframes: [{ time: 100, value: 10, easing: "" }, { time: 800, value: 50, easing: "" }] },
  ],
  ...over,
});

function install(s: SceneState = { ...baseScene(), clips: { k: clip() } }) {
  useScene.setState({ undoStack: [], redoStack: [], gesture: null, sync: null, selection: [] });
  useScene.getState().setScene(s);
}
const sc = () => useScene.getState().scene!;
const tl = () => useTimeline.getState();

beforeEach(() => {
  useTimeline.setState({
    open: true, clipId: null, playhead: 0, playing: false, loop: false, speed: 1, record: false, posed: false,
    zoom: 1, selection: [], draftClip: null, recordDraft: null, collapsed: false, filterToSelection: false,
  });
  install();
});
afterEach(() => {
  cleanup();
  tl().setOpen(false);
  vi.restoreAllMocks();
});

describe("TimelinePanel: opening", () => {
  it("closed it renders nothing", () => {
    useTimeline.setState({ open: false });
    const { container } = render(<TimelinePanel />);
    expect(container).toBeEmptyDOMElement();
  });

  it("open without an open clip: the empty state that says what to do, with the clip list", () => {
    render(<TimelinePanel />);
    expect(screen.getByRole("region", { name: "Timeline" })).toBeInTheDocument();
    expect(screen.getByText("Animate something: select a layer and press + Property")).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Clip list" })).getByText("Entrance")).toBeInTheDocument();
  });

  it("with no clip in the document it says so and 'New clip' creates ONE with a single gesture", async () => {
    install(baseScene());
    useScene.getState().setSelection(["btn"]);
    render(<TimelinePanel />);
    // Nothing to list and nothing to play yet: neither is shown.
    expect(screen.queryByRole("list", { name: "Clip list" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Play" })).toBeNull();
    expect(screen.getByRole("button", { name: "Add property" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Create a clip" }));
    expect(screen.getByRole("list", { name: "Clip list" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Play" })).toBeEnabled();
    expect(Object.keys(sc().clips)).toHaveLength(1);
    const c = Object.values(sc().clips)[0];
    expect(c.targetId).toBe("A");
    expect(tl().clipId).toBe(c.id);
    expect(useScene.getState().undoStack).toHaveLength(1);
  });

  it("someone who cannot edit opens and plays a clip, without the controls that make or change one", async () => {
    useAccess.setState({ role: "view" });
    try {
      render(<TimelinePanel />);
      await userEvent.click(screen.getByRole("button", { name: /Entrance/ }));
      expect(screen.getByRole("button", { name: /^Play/ })).toBeInTheDocument();
      for (const name of ["Record", "New clip", "Duplicate the clip", "Delete the clip", "Clip settings"]) expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Property/ })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Preset/ })).not.toBeInTheDocument();
    } finally {
      useAccess.setState({ role: null });
    }
  });

  it("choosing a clip from the list opens it (and shows tracks and settings)", async () => {
    render(<TimelinePanel />);
    await userEvent.click(screen.getByRole("button", { name: /Entrance/ }));
    expect(tl().clipId).toBe("k");
    expect(screen.getByRole("button", { name: "Clip settings" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Opacity track of btn" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "X track of btn" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Keyframe at/ })).toHaveLength(4);
  });

  it("a clip without tracks shows the invitation to use + Property", () => {
    install({ ...baseScene(), clips: { k: clip({ tracks: [] }) } });
    tl().openClip("k");
    const { container } = render(<TimelinePanel />);
    expect(screen.getByText("Animate something: select a layer and press + Property")).toBeInTheDocument();
    // No row to cross: the line of the current time ran over this sentence.
    expect(container.querySelector("[data-playhead]")).toBeNull();
  });
});

describe("clip settings: one SetClip per change", () => {
  beforeEach(() => tl().openClip("k"));
  // The settings live in a popover from the transport bar: they are opened first.
  const openSettings = () => userEvent.click(screen.getByRole("button", { name: "Clip settings" }));

  it("the trigger", async () => {
    render(<TimelinePanel />);
    await openSettings();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Trigger" }), "hover");
    expect(sc().clips.k.trigger).toBe("hover");
    expect(useScene.getState().undoStack).toHaveLength(1);
  });

  it("the name commits on Enter, only once", async () => {
    render(<TimelinePanel />);
    await openSettings();
    const input = screen.getByRole("textbox", { name: "Clip name" });
    await userEvent.clear(input);
    await userEvent.type(input, "Appearance{Enter}");
    expect(sc().clips.k.name).toBe("Appearance");
    expect(useScene.getState().undoStack).toHaveLength(1);
  });

  it("the duration: keyframes beyond the new end move to the end", async () => {
    render(<TimelinePanel />);
    await openSettings();
    const field = screen.getByRole("textbox", { name: "Duration" });
    await userEvent.clear(field);
    await userEvent.type(field, "300{Enter}");
    expect(sc().clips.k.duration).toBe(300);
    expect(sc().clips.k.tracks[0].keyframes.map((k) => k.time)).toEqual([0, 300]);
  });

  it("infinite and yoyo", async () => {
    render(<TimelinePanel />);
    await openSettings();
    await userEvent.click(screen.getByRole("button", { name: "Repeat forever" }));
    expect(sc().clips.k.repeat).toBe(-1);
    await userEvent.click(screen.getByRole("button", { name: "Yoyo" }));
    expect(sc().clips.k.yoyo).toBe(true);
    expect(useScene.getState().undoStack).toHaveLength(2);
  });

  it("the target is one of the document's frames/groups", async () => {
    render(<TimelinePanel />);
    await openSettings();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Target" }), "B");
    expect(sc().clips.k.targetId).toBe("B");
  });

  it("duplicate and delete from the list", async () => {
    render(<TimelinePanel />);
    await userEvent.click(screen.getByRole("button", { name: "Duplicate the clip" }));
    expect(Object.keys(sc().clips)).toHaveLength(2);
    await userEvent.click(screen.getByRole("button", { name: "Delete the clip" }));
    expect(Object.keys(sc().clips)).toHaveLength(1);
    expect(tl().clipId).toBeNull();
  });
});

describe("keyframe: selection, inspector, keyboard", () => {
  beforeEach(() => tl().openClip("k"));
  const kf = (name: RegExp | string) => screen.getAllByRole("button", { name: new RegExp(`^Keyframe at ${name}`) })[0];

  it("clicking a keyframe selects it, moves the playhead there and shows the inspector", () => {
    render(<TimelinePanel />);
    fireEvent.pointerDown(kf("500 ms"), { button: 0, pointerId: 1, clientX: 100 });
    fireEvent.pointerUp(kf("500 ms"), { button: 0, pointerId: 1, clientX: 100 });
    expect(tl().selection).toEqual([{ track: 0, key: 1 }]);
    expect(tl().playhead).toBe(500);
    const insp = screen.getByRole("complementary", { name: "Keyframe" });
    expect(within(insp).getByRole("textbox", { name: "Time" })).toHaveValue("500");
    // the last keyframe has no segment after it: no curve
    expect(within(insp).queryByRole("combobox", { name: "Easing" })).not.toBeInTheDocument();
    // the first does, and shows its curve
    fireEvent.pointerDown(kf("0 ms"), { button: 0, pointerId: 1, clientX: 20 });
    fireEvent.pointerUp(kf("0 ms"), { button: 0, pointerId: 1, clientX: 20 });
    expect(within(screen.getByRole("complementary", { name: "Keyframe" })).getByRole("combobox", { name: "Easing" })).toHaveValue("linear");
    expect(screen.getByRole("group", { name: "Easing curve" })).toBeInTheDocument();
  });

  it("the inspector changes value and easing with ONE op each", async () => {
    render(<TimelinePanel />);
    fireEvent.pointerDown(kf("500 ms"), { button: 0, pointerId: 1, clientX: 100 });
    fireEvent.pointerUp(kf("500 ms"), { button: 0, pointerId: 1, clientX: 100 });
    const insp = screen.getByRole("complementary", { name: "Keyframe" });
    const v = within(insp).getByRole("textbox", { name: "Value" });
    await userEvent.clear(v);
    await userEvent.type(v, "0.4{Enter}");
    expect(sc().clips.k.tracks[0].keyframes[1].value).toBe(0.4);
    fireEvent.pointerDown(kf("0 ms"), { button: 0, pointerId: 1, clientX: 20 });
    fireEvent.pointerUp(kf("0 ms"), { button: 0, pointerId: 1, clientX: 20 });
    await userEvent.selectOptions(within(screen.getByRole("complementary", { name: "Keyframe" })).getByRole("combobox", { name: "Easing" }), "spring");
    expect(sc().clips.k.tracks[0].keyframes[0].easing).toBe("spring");
    expect(useScene.getState().undoStack).toHaveLength(2);
  });

  it("Delete removes the selected keyframes (ONE op) and NOT the layers selected on the canvas", () => {
    useScene.getState().setSelection(["btn"]);
    render(<TimelinePanel />);
    const b = kf("500 ms");
    fireEvent.pointerDown(b, { button: 0, pointerId: 1, clientX: 100 });
    fireEvent.pointerUp(b, { button: 0, pointerId: 1, clientX: 100 });
    const onWindow = vi.fn();
    window.addEventListener("keydown", onWindow);
    fireEvent.keyDown(screen.getByRole("region", { name: "Timeline" }), { key: "Delete" });
    window.removeEventListener("keydown", onWindow);
    expect(onWindow).not.toHaveBeenCalled(); // the key does not reach the global listeners (which would delete the node)
    expect(sc().clips.k.tracks[0].keyframes.map((k) => k.time)).toEqual([0]);
    expect(sc().nodes.has("btn")).toBe(true);
    expect(useScene.getState().undoStack).toHaveLength(1);
    expect(tl().selection).toEqual([]);
  });

  it("Ctrl+D duplicates at the playhead; the arrows move by one grid step", () => {
    render(<TimelinePanel />);
    const b = kf("500 ms");
    fireEvent.pointerDown(b, { button: 0, pointerId: 1, clientX: 100 });
    fireEvent.pointerUp(b, { button: 0, pointerId: 1, clientX: 100 });
    tl().setPlayhead(700);
    fireEvent.keyDown(screen.getByRole("region", { name: "Timeline" }), { key: "d", ctrlKey: true });
    expect(sc().clips.k.tracks[0].keyframes.map((k) => k.time)).toEqual([0, 500, 700]);
    // the selection is now the copy (at 700): right arrow = +10 ms
    const copy = screen.getAllByRole("button", { name: /^Keyframe at 700 ms/ })[0];
    fireEvent.keyDown(copy, { key: "ArrowRight" });
    expect(sc().clips.k.tracks[0].keyframes.map((k) => k.time)).toEqual([0, 500, 710]);
  });

  it("dragging a keyframe: draft during the gesture, ONE op on release, snapped to the grid", () => {
    render(<TimelinePanel />);
    const b = kf("500 ms");
    fireEvent.pointerDown(b, { button: 0, pointerId: 1, clientX: 200 });
    // +50 px = +107 ms at PPM px/ms: 500 + 107 = 607 -> grid 610
    fireEvent.pointerMove(b, { pointerId: 1, clientX: 250 });
    expect(tl().draftClip?.tracks[0].keyframes[1].time).toBe(610);
    expect(useScene.getState().undoStack).toHaveLength(0); // no op during the drag
    expect(sc().clips.k.tracks[0].keyframes[1].time).toBe(500);
    fireEvent.pointerUp(b, { pointerId: 1, clientX: 250 });
    expect(sc().clips.k.tracks[0].keyframes[1].time).toBe(610);
    expect(tl().draftClip).toBeNull();
    expect(useScene.getState().undoStack).toHaveLength(1);
    expect(tl().selection).toEqual([{ track: 0, key: 1 }]);
  });

  it("Shift releases snapping", () => {
    render(<TimelinePanel />);
    const b = kf("500 ms");
    fireEvent.pointerDown(b, { button: 0, pointerId: 1, clientX: 200 });
    fireEvent.pointerMove(b, { pointerId: 1, clientX: 250, shiftKey: true });
    expect(tl().draftClip?.tracks[0].keyframes[1].time).toBe(607);
    fireEvent.pointerCancel(b, { pointerId: 1 });
    expect(tl().draftClip).toBeNull();
    expect(useScene.getState().undoStack).toHaveLength(0);
  });

  it("someone who cannot edit selects a keyframe, and dragging it moves nothing", () => {
    useAccess.setState({ role: "view" });
    try {
      render(<TimelinePanel />);
      const b = kf("500 ms");
      fireEvent.pointerDown(b, { button: 0, pointerId: 1, clientX: 200 });
      fireEvent.pointerMove(b, { pointerId: 1, clientX: 250 });
      expect(tl().draftClip).toBeNull();
      fireEvent.pointerUp(b, { pointerId: 1, clientX: 250 });
      expect(sc().clips.k.tracks[0].keyframes[1].time).toBe(500);
      expect(useScene.getState().undoStack).toHaveLength(0);
      expect(tl().selection).toEqual([{ track: 0, key: 1 }]);
      expect(screen.queryByRole("button", { name: "Add a keyframe at the playhead on X" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /^Remove the .* track$/ })).not.toBeInTheDocument();
    } finally {
      useAccess.setState({ role: null });
    }
  });

  it("a wobble under the threshold is a click, not a drag", () => {
    render(<TimelinePanel />);
    const b = kf("500 ms");
    fireEvent.pointerDown(b, { button: 0, pointerId: 1, clientX: 200 });
    fireEvent.pointerMove(b, { pointerId: 1, clientX: 201 });
    expect(tl().draftClip).toBeNull();
    fireEvent.pointerUp(b, { pointerId: 1, clientX: 201 });
    expect(useScene.getState().undoStack).toHaveLength(0);
  });

  it("a double click on a row adds a keyframe with the sampled value", () => {
    render(<TimelinePanel />);
    const lane = screen.getByRole("group", { name: "Opacity track of btn" });
    // x = 16 (PAD) + 250 ms * PPM; getBoundingClientRect in jsdom is all zeros
    fireEvent.doubleClick(lane, { clientX: 16 + 250 * PPM });
    const ks = sc().clips.k.tracks[0].keyframes;
    expect(ks.map((k) => k.time)).toEqual([0, 250, 500]);
    expect(ks[1].value).toBeGreaterThan(0.3); // easing "" (linear) between 0 and 1 with an easeOut curve after: sampled, not zero
    expect(useScene.getState().undoStack).toHaveLength(1);
  });

  it("the row's button adds a keyframe at the playhead", async () => {
    tl().setPlayhead(300);
    render(<TimelinePanel />);
    await userEvent.click(screen.getByRole("button", { name: "Add a keyframe at the playhead on X" }));
    expect(sc().clips.k.tracks[1].keyframes.map((k) => k.time)).toEqual([100, 300, 800]);
  });

  it("removing a track", async () => {
    render(<TimelinePanel />);
    await userEvent.click(screen.getByRole("button", { name: "Remove the X track" }));
    expect(sc().clips.k.tracks.map((t) => t.prop)).toEqual(["opacity"]);
  });
});

describe("transport", () => {
  beforeEach(() => {
    vi.stubGlobal("requestAnimationFrame", () => 1);
    vi.stubGlobal("cancelAnimationFrame", () => {});
    tl().openClip("k");
  });

  it("Space with focus inside the timeline toggles play/pause, and does not reach the global pan", () => {
    render(<TimelinePanel />);
    const panel = screen.getByRole("region", { name: "Timeline" });
    const onWindow = vi.fn();
    window.addEventListener("keydown", onWindow);
    fireEvent.keyDown(panel, { code: "Space", key: " " });
    window.removeEventListener("keydown", onWindow);
    expect(tl().playing).toBe(true);
    expect(onWindow).not.toHaveBeenCalled();
    fireEvent.keyDown(panel, { code: "Space", key: " " });
    expect(tl().playing).toBe(false);
  });

  it("outside the timeline space stays the pan's: nobody listens on the window for this", () => {
    render(<TimelinePanel />);
    fireEvent.keyDown(window, { code: "Space", key: " " });
    expect(tl().playing).toBe(false);
  });

  it("buttons: play, pause, stop, loop, speed, record", async () => {
    render(<TimelinePanel />);
    await userEvent.click(screen.getByRole("button", { name: "Play" }));
    expect(tl().playing).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(tl().playing).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Repeat in loop" }));
    expect(tl().loop).toBe(true);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Speed" }), "0.5");
    expect(tl().speed).toBe(0.5);
    await userEvent.click(screen.getByRole("button", { name: "Record" }));
    expect(tl().record).toBe(true);
    expect(screen.getByRole("button", { name: "Record" })).toHaveAttribute("aria-pressed", "true");
    // armed: the panel's border turns red, it is the indicator that is visible even at a glance
    expect(screen.getByRole("region", { name: "Timeline" }).className).toContain("border-danger");
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(tl().playhead).toBe(0);
  });

  it("the ruler scrubs the playhead (snapped to 10 ms) and shows the current time", () => {
    render(<TimelinePanel />);
    const ruler = screen.getByRole("slider", { name: "Playhead" });
    fireEvent.pointerDown(ruler, { button: 0, pointerId: 1, clientX: 16 + 333 * PPM });
    expect(tl().playhead).toBe(330);
    expect(tl().posed).toBe(true);
    expect(screen.getByLabelText("Current time")).toHaveTextContent("0:00.330");
    fireEvent.keyDown(ruler, { key: "ArrowRight" });
    expect(tl().playhead).toBe(340);
  });

  it("Record is disabled without an open clip", () => {
    tl().openClip(null);
    render(<TimelinePanel />);
    expect(screen.getByRole("button", { name: "Record" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Play" })).toBeDisabled();
  });
});

describe("+ Property and presets", () => {
  it("+ Property on the selected layer adds the track to the open clip", async () => {
    tl().openClip("k");
    useScene.getState().setSelection(["btn"]);
    render(<TimelinePanel />);
    await userEvent.click(screen.getByRole("button", { name: "Add property" }));
    // opacity and X are already there: disabled; Scale is free
    expect(await screen.findByRole("menuitem", { name: /Opacity/ })).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(screen.getByRole("menuitem", { name: /Scale/ }));
    expect(sc().clips.k.tracks.map((t) => t.prop)).toEqual(["opacity", "x", "scale"]);
    expect(useScene.getState().undoStack).toHaveLength(1);
  });

  it("says so when an edit went to the layer and not to its animation", () => {
    tl().openClip("k");
    render(<TimelinePanel />);
    act(() => { useTimeline.setState({ unrecorded: true }); });
    expect(screen.getByText(/turn on Record first/)).toBeInTheDocument();
    act(() => { tl().setPlayhead(1); });
    expect(screen.queryByText(/turn on Record first/)).toBeNull();
  });

  it("invites nobody who can only look to animate", () => {
    useAccess.setState({ role: "view" });
    try {
      install({ ...baseScene(), clips: { k: clip({ tracks: [] }) } });
      tl().setOpen(true);
      tl().openClip("k");
      render(<TimelinePanel />);
      expect(screen.getByText("Nothing moves in this clip yet.")).toBeInTheDocument();
      act(() => install({ ...baseScene(), clips: {} }));
      expect(screen.getByText("No animations in this document yet.")).toBeInTheDocument();
      expect(screen.queryByText(/Animate something/)).toBeNull();
      expect(screen.queryByRole("button", { name: "Create a clip" })).toBeNull();
    } finally {
      act(() => useAccess.setState({ role: null }));
    }
  });

  it("+ Effect shows the effect at once, + Property leaves the layer as it is", () => {
    tl().openClip("k");
    addPropertyTracks(sc(), ["btn"], "scale");
    expect(tl().posed).toBe(false);
    addPropertyTracks(sc(), ["btn"], "fx.ec.channel.invert.blend");
    expect(tl().posed).toBe(true);
  });

  it("says that effects need the GPU renderer, and turns it on; a sound effect needs nothing", async () => {
    const withTrack = (prop: string) => install({ ...baseScene(), clips: { k: clip({ tracks: [{ nodeId: "btn", prop, keyframes: [{ time: 0, value: 0, easing: "" }] }] }) } });
    useRenderer.getState().setChoice("cpu");
    withTrack("fx.ec.audio.reverb.time");
    tl().openClip("k");
    render(<TimelinePanel />);
    expect(screen.queryByText(/GPU renderer/)).toBeNull();
    act(() => withTrack("fx.ec.blur.gaussian.blurriness"));
    expect(screen.getByText(/does not show the effects yet/)).toBeInTheDocument();
    act(() => useRenderer.setState({ choice: "cpu", status: "error", error: "no WebGL" }));
    expect(screen.getByText(/did not start here/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect([useRenderer.getState().choice, tl().posed]).toEqual(["gpu", true]);
    expect(screen.queryByText(/GPU renderer/)).toBeNull();
    act(() => useRenderer.getState().setChoice("cpu"));
  });

  it("+ Effect with a second layer: picking the layer adds the effect, with that layer", async () => {
    tl().openClip("k");
    useScene.getState().setSelection(["btn"]);
    render(<TimelinePanel />);
    await userEvent.click(screen.getByRole("button", { name: "Add effect" }));
    await userEvent.type(await screen.findByRole("searchbox", { name: "Search effects" }), "stabilizer color");
    expect(screen.getAllByRole("menuitem")).toHaveLength(1); // the words in any order; not Warp Stabilizer
    await userEvent.click(screen.getByRole("menuitem"));
    const layers = await screen.findByRole("menu", { name: /Color Stabilizer/ });
    await userEvent.click(within(layers).getAllByRole("menuitem")[0]!);
    const added = sc().clips.k.tracks.filter((x) => x.prop.includes("ec.color.colorstabilizer"));
    expect(new Set(added.map((x) => x.prop)).size).toBe(added.length);
    expect(added).toHaveLength(2); // the layer, and the first parameter: once each
  });

  it("+ Effect says why a layer elsewhere cannot join a clip that has tracks", async () => {
    tl().openClip("k");
    const other = Object.keys(Object.fromEntries([...sc().nodes.values()].map((n) => [n.id, n]))).find((id) => isOutsideClip(sc(), sc().clips.k, [id]))!;
    useScene.getState().setSelection([other]);
    render(<TimelinePanel />);
    await userEvent.click(screen.getByRole("button", { name: "Add effect" }));
    expect(await screen.findByText(/outside the clip's target/)).toBeInTheDocument();
    expect(screen.queryByRole("menuitem")).toBeNull();
  });

  it("without a selection the menu is off", () => {
    tl().openClip("k");
    render(<TimelinePanel />);
    expect(screen.getByRole("button", { name: "Add property" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Animate with a preset" })).toBeDisabled();
  });

  it("a preset creates a new clip with ONE gesture and opens it", async () => {
    useScene.getState().setSelection(["btn"]);
    render(<TimelinePanel />);
    await userEvent.click(screen.getByRole("button", { name: "Animate with a preset" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /Fade in/ }));
    expect(Object.keys(sc().clips)).toHaveLength(2);
    const made = Object.values(sc().clips).find((c) => c.id !== "k")!;
    expect(made.name).toMatch(/Fade in/);
    expect(tl().clipId).toBe(made.id);
    expect(useScene.getState().undoStack).toHaveLength(1);
  });
});

describe("resize and collapse", () => {
  it("the height changes with the arrows on the edge and is saved", () => {
    render(<TimelinePanel />);
    const h0 = tl().height;
    fireEvent.keyDown(screen.getByRole("separator", { name: "Timeline height" }), { key: "ArrowUp" });
    expect(tl().height).toBe(h0 + 24);
  });

  it("collapsing hides the body and leaves the header", async () => {
    render(<TimelinePanel />);
    await userEvent.click(screen.getByRole("button", { name: "Collapse the timeline" }));
    expect(screen.queryByRole("toolbar", { name: "Transport" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Expand the timeline" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Close the timeline" }));
    expect(tl().open).toBe(false);
  });
});

describe("clip settings in another language", () => {
  afterEach(() => { act(() => { useLanguage.getState().set("system"); }); });

  it("Italian: the fields, the trigger names and the hint under them", () => {
    act(() => { useLanguage.getState().set("it"); });
    render(<ClipSettings clip={clip({ trigger: "loop", yoyo: true })} />);
    const group = screen.getByRole("group", { name: "Impostazioni della clip" });
    expect(screen.getByRole("textbox", { name: "Nome della clip" })).toHaveValue("Entrance");
    const trigger = screen.getByRole("combobox", { name: "Attivazione" }) as HTMLSelectElement;
    expect([...trigger.options].map((o) => o.textContent)).toEqual(["Ingresso", "Passaggio del mouse", "Tocco", "Ciclo", "Manuale"]);
    // The values on the wire do not change with the language.
    expect([...trigger.options].map((o) => o.value)).toEqual(["enter", "hover", "tap", "loop", "manual"]);
    expect(group).toHaveTextContent("Come Ingresso, ma non finisce mai");
    expect(screen.getByRole("textbox", { name: "Durata" })).toHaveValue("1000");
    expect(screen.getByRole("button", { name: "Ripeti all’infinito" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Yo-yo" })).toHaveTextContent("Sì: le ripetizioni dispari vanno al contrario");
    expect(screen.getByRole("combobox", { name: "Destinazione" })).toBeInTheDocument();
  });
});

describe("the timeline in another language", () => {
  afterEach(() => { act(() => { useLanguage.getState().set("system"); }); });

  it("Italian: the empty panel, the clip list and the transport", () => {
    act(() => { useLanguage.getState().set("it"); });
    render(<TimelinePanel />);
    const panel = screen.getByRole("region", { name: "Timeline" });
    expect(within(panel).getByText("Anima qualcosa: seleziona un livello e premi + Proprietà")).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Crea una clip" })).toBeInTheDocument();

    const clips = screen.getByRole("region", { name: "Clip" });
    expect(within(clips).getByRole("button", { name: "Nuova clip" })).toBeInTheDocument();
    expect(within(clips).getByRole("button", { name: "Solo le clip della selezione" })).toBeInTheDocument();
    // The clip's name is document content; its trigger and its count of tracks are translated.
    const row = within(screen.getByRole("list", { name: "Elenco delle clip" })).getByRole("button", { name: /Entrance/ });
    expect(row).toHaveTextContent("Ingresso");
    expect(row).toHaveTextContent("2 tracce");

    const bar = screen.getByRole("toolbar", { name: "Controlli di riproduzione" });
    for (const name of ["Comprimi la timeline", "Vai all’inizio", "Riproduci", "Ferma", "Ripeti in ciclo", "Registra", "Aggiungi proprietà", "Aggiungi effetto", "Suono", "Anima con un predefinito", "Chiudi la timeline"]) {
      expect(within(bar).getByRole("button", { name })).toBeInTheDocument();
    }
    expect(within(bar).getByRole("combobox", { name: "Velocità" })).toBeInTheDocument();
    expect(within(bar).getByRole("status", { name: "Tempo corrente" })).toBeInTheDocument();
  });

  it("Italian: an effect track says its layer in Italian and keeps the effect's and the layer's names", () => {
    act(() => { useLanguage.getState().set("it"); });
    const matte = (layerId: string) => ({ nodeId: "btn", prop: fxLayerProp("ec.channel.setmatte", layerId), keyframes: [{ time: 0, value: 1, easing: "" }] });
    install({ ...baseScene(), clips: { k: clip({ tracks: [matte("btn"), matte("nobody")] }) } });
    tl().openClip("k");
    render(<TimelinePanel />);
    const name = sc().nodes.get("btn")!.name;
    expect(screen.getByRole("group", { name: `Traccia Set Matte · Livello: ${name} di ${name}` })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: `Traccia Set Matte · Livello: (mancante) di ${name}` })).toBeInTheDocument();
  });

  it("Italian: a ready-made clip carries the name it was picked by", async () => {
    act(() => { useLanguage.getState().set("it"); });
    install({ ...baseScene(), clips: {} });
    useScene.getState().setSelection(["btn"]);
    useTimeline.setState({ open: true });
    render(<TimelinePanel />);
    await userEvent.click(screen.getByRole("button", { name: "Anima con un predefinito" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /Dissolvenza in entrata/ }));
    expect(Object.values(sc().clips).map((c) => c.name)).toEqual(["Dissolvenza in entrata 1"]);
  });

  it("Italian: the tracks, a keyframe and its inspector", () => {
    act(() => { useLanguage.getState().set("it"); });
    tl().openClip("k");
    render(<TimelinePanel />);
    expect(screen.getByRole("slider", { name: "Indicatore di riproduzione" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Adatta alla clip" })).toBeInTheDocument();
    // A built-in property is translated (Opacità); the layer's name is the document's.
    const name = sc().nodes.get("btn")!.name;
    expect(screen.getByRole("group", { name: `Traccia Opacità di ${name}` })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Rimuovi la traccia Opacità" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Aggiungi un fotogramma chiave all’indicatore su X" })).toBeInTheDocument();

    const first = screen.getAllByRole("button", { name: /^Fotogramma chiave a 0 ms, valore 0$/ })[0];
    fireEvent.pointerDown(first, { button: 0, pointerId: 1, clientX: 20 });
    fireEvent.pointerUp(first, { button: 0, pointerId: 1, clientX: 20 });
    const insp = screen.getByRole("complementary", { name: "Fotogramma chiave" });
    expect(insp).toHaveTextContent("Opacità · fotogramma chiave 1 di 2");
    expect(within(insp).getByRole("textbox", { name: "Tempo" })).toHaveValue("0");
    expect(within(insp).getByRole("textbox", { name: "Valore" })).toBeInTheDocument();
    expect(insp).toHaveTextContent("Curva verso il successivo");
    const easing = within(insp).getByRole("combobox", { name: "Andamento" }) as HTMLSelectElement;
    expect([...easing.options].map((o) => o.textContent)).toEqual(["Lineare", "Ease in", "Ease out", "Ease in-out", "Molla", "Curva…"]);
    expect(within(insp).getByRole("group", { name: "Curva di andamento" })).toBeInTheDocument();
    expect(within(insp).getByRole("button", { name: "Punto di controllo 2" })).toBeInTheDocument();
  });

  it("the arrow keys move a keyframe whatever the language of its name", () => {
    act(() => { useLanguage.getState().set("it"); });
    tl().openClip("k");
    render(<TimelinePanel />);
    const key = screen.getAllByRole("button", { name: /^Fotogramma chiave a 500 ms/ })[0];
    fireEvent.pointerDown(key, { button: 0, pointerId: 1, clientX: 100 });
    fireEvent.pointerUp(key, { button: 0, pointerId: 1, clientX: 100 });
    const before = sc().clips.k.tracks[0].keyframes[1].time;
    fireEvent.keyDown(key, { key: "ArrowRight" });
    expect(sc().clips.k.tracks[0].keyframes[1].time).toBeGreaterThan(before);
  });

  it("follows a language switch while it is open", () => {
    render(<TimelinePanel />);
    expect(screen.getByRole("toolbar", { name: "Transport" })).toBeInTheDocument();
    // On a phone its buttons are one line that scrolls; the way out is beside the line, not at its end.
    const line = screen.getByRole("toolbar", { name: "Transport" }).firstElementChild!;
    expect(line.className).toContain("max-sm:overflow-x-auto");
    expect(line).not.toContainElement(screen.getByRole("button", { name: "Close the timeline" }));
    act(() => { useLanguage.getState().set("it"); });
    expect(screen.getByRole("toolbar", { name: "Controlli di riproduzione" })).toBeInTheDocument();
  });
});
