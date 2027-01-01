import { useScene } from "@/store/store";
import { Section } from "@/ui/ds";
import { SegButtons, type SegOption } from "@/ui/ds/props-controls";
import { connectorOf } from "@/vector/connector";
import { connectOps, setConnectorOps, type ConnectorOptions } from "@/vector/connect";

type Route = NonNullable<ConnectorOptions["route"]>;
type Head = NonNullable<ConnectorOptions["head"]>;
const ROUTES: readonly SegOption<Route>[] = [{ value: "straight", label: "Straight" }, { value: "elbow", label: "Elbow" }];
const line = (d: string) => (
  <svg viewBox="0 0 24 16" width="24" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
const HEADS: readonly SegOption<Head>[] = [
  { value: "none", label: "No arrow", art: line("M3 8h18") },
  { value: "end", label: "Arrow", art: line("M3 8h18M17 4l4 4-4 4") },
  { value: "both", label: "Both", art: line("M3 8h18M17 4l4 4-4 4M7 4L3 8l4 4") },
];

/** Connects the two selected nodes with a connector (ONE gesture); the first one selected is where it starts. */
export function runConnect(opts: ConnectorOptions = {}): void {
  const store = useScene.getState();
  const scene = store.scene;
  if (!scene || store.selection.length !== 2) return;
  const res = connectOps(scene, store.selection[0], store.selection[1], opts);
  if (!res) return;
  store.beginGesture();
  store.setSelection(res.selection);
  store.endGesture(res.ops);
}

function runSet(opts: ConnectorOptions): void {
  const store = useScene.getState();
  const n = store.selection.length === 1 ? store.scene?.nodes.at(store.selection[0]) : undefined;
  if (!n) return;
  const ops = setConnectorOps(n, opts);
  if (ops.length === 0) return;
  store.beginGesture();
  store.endGesture(ops);
}

/**
 * A connector selected: its route and arrowheads. It keeps following the shapes it joins (store/connectors.ts).
 * To make one of two objects is in the right-click menu and in the palette: as the first row of the panel, for every
 * two objects selected, it stood above aligning them.
 */
export function ConnectorControls() {
  // A string, not the spec object: a selector returning a fresh object every time never settles.
  const key = useScene((s) => {
    const n = s.selection.length === 1 ? s.scene?.nodes.at(s.selection[0]) : undefined;
    const c = n ? connectorOf(n) : null;
    return c ? `${c.route}|${c.head}` : "";
  });
  const spec = key ? { route: key.split("|")[0], head: key.split("|")[1] } : null;
  if (spec) {
    return (
      <Section title="Connector">
        <div className="flex flex-col gap-1.5">
          <SegButtons label="Connector" value={spec.route as Route} options={ROUTES} onPick={(route) => runSet({ route })} />
          <SegButtons label="Arrow" value={spec.head as Head} options={HEADS} onPick={(head) => runSet({ head })} />
        </div>
      </Section>
    );
  }
  return null;
}
