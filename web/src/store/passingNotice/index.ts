import { useFlowUi } from "@/store/flowUi";
import { useScene } from "@/store/store";

/**
 * A notice about what is selected, or drawn, right now ("The page is empty"): with the drawing, the selection, the
 * page or the mode changed it would be a lie, so it goes by itself.
 */
export function sayUntilNextChange(notice: string): void {
  useScene.setState({ notice });
  const { scene, selection, currentPageId } = useScene.getState();
  const { mode, presenting } = useFlowUi.getState();
  const end = () => {
    stopScene();
    stopMode();
    if (useScene.getState().notice === notice) useScene.setState({ notice: null });
  };
  const stopScene = useScene.subscribe((st) => {
    if (st.notice !== notice || st.scene !== scene || st.selection !== selection || st.currentPageId !== currentPageId) end();
  });
  const stopMode = useFlowUi.subscribe((st) => { if (st.mode !== mode || st.presenting !== presenting) end(); });
}
