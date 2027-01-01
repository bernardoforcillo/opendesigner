import { IconButton } from "@/ui/ds";
import { tryPrototype } from "@/flow/tryPrototype";
import { verticalOf } from "@/store/docSettings";
import { useScene } from "@/store/store";
import { verticalDef } from "@/verticals";

/** Plays the prototype from any mode. Nothing for a book or a poster, which have none. */
export function TryButton({ size }: { size?: number }) {
  const hasFlows = useScene((s) => verticalDef(verticalOf(s.scene)).modes.includes("flows"));
  return hasFlows ? <IconButton icon="play" label="Try the prototype" size={size} onPress={tryPrototype} /> : null;
}
