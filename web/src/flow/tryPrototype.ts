import { currentT } from "@/i18n";
import { useFlowUi } from "@/store/flowUi";
import { useScene } from "@/store/store";

/** Opens the prototype, wherever one is. Without a flow there is nothing to present: it stops at Flows and says what is missing. */
export function tryPrototype(): void {
  const ui = useFlowUi.getState();
  ui.setMode("flows");
  if (Object.keys(useScene.getState().scene?.flows ?? {}).length > 0) ui.setPresenting(true);
  else useScene.setState({ notice: currentT().t("Connect two screens first: then the prototype can be tried.") });
}
