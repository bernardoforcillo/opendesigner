import { useEffect, useState } from "react";
import { useScene } from "@/store/store";
import { canvasMeasure } from "@/export/exportScene";
import { preflightContents, preflightScene, type PreflightIssue } from "@/export/preflight";
import type { MeasureText } from "@/renderer/text";
import type { SceneState } from "@/store/types";

// THE LIVE PREFLIGHT: the document checked as it is edited, for the status bar's verdict and the
// Preflight panel. It is `preflightScene` (export/preflight.ts) with a real text measure, so text that
// does not fit its frame is found.

let measure: MeasureText | null | undefined;
export function measurer(): MeasureText | undefined {
  if (measure === undefined) {
    // No 2D canvas (a test environment): the text-fit check is skipped, the rest still runs.
    try { measure = canvasMeasure(() => document.createElement("canvas")); } catch { measure = null; }
  }
  return measure ?? undefined;
}

export const liveIssues = (scene: SceneState): PreflightIssue[] => [...preflightContents(scene), ...preflightScene(scene, { live: true }, measurer())];

/** The live issues of the open document, recomputed shortly after edits settle (measuring every text is not free). */
export function usePreflight(): PreflightIssue[] {
  const scene = useScene((s) => s.scene);
  const [issues, setIssues] = useState<PreflightIssue[]>(() => (scene ? liveIssues(scene) : []));
  useEffect(() => {
    if (!scene) { setIssues([]); return; }
    const t = setTimeout(() => setIssues(liveIssues(scene)), 300);
    return () => clearTimeout(t);
  }, [scene]);
  return issues;
}
