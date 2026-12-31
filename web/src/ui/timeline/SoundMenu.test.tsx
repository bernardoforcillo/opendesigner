// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { baseScene } from "@/flow/testSupport";
import { nodesOf } from "@/store/nodeMap";
import { useAccess } from "@/rpc/access";
import { useScene } from "@/store/store";
import type { NodeLite } from "@/store/types";
import { SoundMenu } from "@/ui/timeline/SoundMenu";
import { Transport } from "@/ui/timeline/Transport";

const attachPlayer = vi.hoisted(() => vi.fn(() => () => undefined));
vi.mock("@/animation/audio/player", () => ({ attachAudioPlayer: attachPlayer }));

const sync = { submit(op: Op) { useScene.getState().applyPending(op); useScene.getState().apply(op); } };
const role = useAccess.getState().role;
const meta = () => useScene.getState().scene!.nodes.at("btn").meta;

beforeEach(() => {
  const scene = baseScene();
  const nodes: Record<string, NodeLite> = {};
  for (const n of scene.nodes.values() as Iterable<NodeLite>) nodes[n.id] = n.id === "btn" ? { ...n, meta: { "audio.hash": "a".repeat(64), "audio.name": "Bell" } } : n;
  useScene.getState().setScene({ ...scene, nodes: nodesOf(nodes) });
  useScene.setState({ selection: ["btn"], gesture: null, sync: sync as never, undoStack: [], redoStack: [] });
});
afterEach(() => { cleanup(); useAccess.setState({ role }); attachPlayer.mockClear(); });

it("says when the sound starts, as one undo step", () => {
  render(<SoundMenu />);
  const box = screen.getByRole("textbox", { name: /Sound starts at/ });
  expect(box).toHaveValue("0");
  fireEvent.change(box, { target: { value: "400" } });
  fireEvent.blur(box);
  expect(meta()?.["audio.start"]).toBe("400");
  expect(useScene.getState().undoStack).toHaveLength(1);
});

it("has no start to give for a layer without a sound", () => {
  useScene.setState({ selection: ["A"] });
  render(<SoundMenu />);
  expect(screen.queryByRole("textbox")).toBeNull();
});

it("plays the sound for someone who can only look, too", () => {
  useAccess.setState({ role: "view" });
  render(<Transport clip={null} />);
  expect(screen.queryByRole("button", { name: "Sound" })).toBeNull();
  expect(attachPlayer).toHaveBeenCalledTimes(1);
});
