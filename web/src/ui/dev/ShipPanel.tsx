import { useState } from "react";
import { errorText } from "@/rpc/errorText";
import { useScene } from "@/store/store";
import { measureNode, type Measurement } from "@/dev/measure";
import { refreshCode, useCodegen, type CodeTarget } from "@/dev/codegen";
import { AGENT_PROMPT, AGENT_TOOLS, projectZip, shipCommands, shipScript, zipName } from "@/dev/ship";
import { downloadBytes } from "@/dev/zip";
import { SHIPPED_EVENT } from "@/home/docPrefs";
import { useT, type MessageKey } from "@/i18n";
import { Badge, Button, EmptyState, cls } from "@/ui/ds";
import { DevIcon } from "@/ui/ds/dev-parts";
import { CopyButton } from "@/ui/dev/CopyButton";
import { DevStatusSection } from "@/ui/dev/DevStatusSection";
import { useReadiness } from "@/ui/dev/useReadiness";

// "SHIP" (right column of Develop): the last mile. A button that downloads
// the project zip, the commands to run and verify it (copyable one by
// one or all together) and, for those working with an agent, the MCP tool names.
// Little text, no walls: every row is something you copy or press.

function Cmd({ command }: { command: string }) {
  const { t } = useT();
  return (
    <div className="group flex items-start gap-1 rounded-md bg-surface-2 py-1.5 pl-2 pr-1 ring-1 ring-inset ring-line">
      <span aria-hidden="true" className="select-none font-mono text-[12px] leading-5 text-fg-subtle">$</span>
      <code className="min-w-0 flex-1 whitespace-pre-wrap break-all font-mono text-[12px] leading-5 text-fg">{command}</code>
      <CopyButton text={command} iconOnly label={t("Copy: {command}", { command })} />
    </div>
  );
}

const SIDES = ["top", "right", "bottom", "left"] as const;
const SIDE_LABEL: Record<(typeof SIDES)[number], MessageKey> = { top: "Top", right: "Right", bottom: "Bottom", left: "Left" };

// The redlines of the selected node: its size and position and the gaps around it, in px.
function Measurements({ m }: { m: Measurement }) {
  const rows = SIDES.filter((k) => m.toParent[k] !== null || m.toSibling[k] !== null);
  const { t } = useT();
  return (
    <section className="border-t border-line p-3" data-testid="measurements">
      <h3 className={`${cls.sectionTitle} mb-2`}>{t("Measurements · {name}", { name: m.name })}</h3>
      <p className="mb-1.5 font-mono text-[12px] text-fg">{t("{width} × {height} at {x}, {y}", { width: m.width, height: m.height, x: m.x, y: m.y })}</p>
      {rows.length > 0 && (
        <table className="w-full text-[12px]">
          <thead><tr className="text-left text-[11px] text-fg-subtle"><th className="font-medium">{t("Side")}</th><th className="font-medium">{t("To parent")}</th><th className="font-medium">{t("To sibling")}</th></tr></thead>
          <tbody>
            {rows.map((k) => (
              <tr key={k} className="font-mono tabular-nums text-fg">
                <td className="font-sans capitalize text-fg-muted">{t(SIDE_LABEL[k])}</td>
                <td>{m.toParent[k] ?? "–"}</td>
                <td>{m.toSibling[k] ?? "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** The other formats the project can be downloaded as, under the main React zip. */
const OTHER_FORMATS: readonly { target: CodeTarget; label: string }[] = [
  { target: "html", label: "HTML" },
  { target: "swiftui", label: "SwiftUI" },
  { target: "compose", label: "Compose" },
  { target: "leptos", label: "Leptos" },
];

export function ShipPanel() {
  const scene = useScene((s) => s.scene);
  const selected = useScene((s) => (s.selection.length === 1 ? s.selection[0] : null));
  const measured = scene && selected ? measureNode(scene, selected) : null;
  const r = useReadiness();
  const reactState = useCodegen((s) => s.byTarget.react);
  const [busy, setBusy] = useState<CodeTarget | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { t, tn, tx } = useT();

  if (!scene) return <EmptyState icon="info" title={t("No document")} />;
  const docName = scene.name;
  const steps = shipCommands(docName, zipName(docName, "react"));
  const fileCount = reactState.docId === scene.id ? reactState.files.length : 0;

  // The download ALWAYS regenerates: the zip must reflect the document as it is now,
  // not the last debounce (and the request costs a moment).
  const download = async (target: CodeTarget) => {
    setBusy(target);
    setError(null);
    try {
      await refreshCode(target);
      const st = useCodegen.getState().byTarget[target];
      if (st.status === "error" || st.files.length === 0) throw new Error(st.error ?? t("no files generated"));
      downloadBytes(zipName(docName, target), projectZip(st.files));
      // The onboarding checklist (home/CanvasOnboarding) ticks "Ship" from here.
      window.dispatchEvent(new Event(SHIPPED_EVENT));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const blockers = r?.blockers ?? 0;
  // One sentence around the command, so each language can put the command where it reads best.
  const [cliBefore, cliAfter = ""] = t("From the command line: {command} lists what is left to build.").split("{command}");
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="ship-panel">
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-3">
        <h2 className="text-[13px] font-semibold text-fg">{t("Ship")}</h2>
        <span className="ml-auto" />
        {r && (blockers > 0 ? <Badge tone="warn">{t("{n} to fix", { n: blockers })}</Badge> : <Badge tone="ok">{t("Ready")}</Badge>)}
      </header>
      <div className="relative min-h-0 flex-1 overflow-y-auto">
        <section className="flex flex-col gap-2 p-3">
          <Button variant="primary" icon="download" className="h-8 w-full" isDisabled={busy !== null || (r?.screens.length ?? 0) === 0} onPress={() => void download("react")}>
            {busy === "react" ? t("Preparing the zip…") : t("Download the project")}
          </Button>
          <p className="text-[12px] leading-snug text-fg-subtle">
            {fileCount > 0
              ? tn("Vite + React + Tailwind project, {n} files, with routes, navigation and e2e flow tests.", fileCount)
              : t("Vite + React + Tailwind project, with routes, navigation and e2e flow tests.")}
          </p>
          {blockers > 0 && (
            <p className="rounded-md bg-warn-soft px-2 py-1.5 text-[12px] leading-snug text-warn">
              {tn("With {n} open issues the zip is still generated, but routes and tests may be incomplete.", blockers)}
            </p>
          )}
          {error && <p role="alert" className="rounded-md bg-danger-soft px-2 py-1.5 text-[12px] leading-snug text-danger">{t("Export failed: {error}", { error })}</p>}
          {/* By name, on one line: four file names as long as the document's took more room than the button. */}
          <div role="group" aria-label={t("Other formats")} className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 text-[12px]">
          <span aria-hidden="true" className="text-fg-subtle">{t("Other formats")}</span>
          {OTHER_FORMATS.map((f) => (
            <button
              key={f.target}
              type="button"
              disabled={busy !== null || (r?.screens.length ?? 0) === 0}
              onClick={() => void download(f.target)}
              title={zipName(docName, f.target)}
              className="rounded text-accent outline-none hover:underline focus-visible:shadow-[var(--ring)] disabled:opacity-40"
            >
              {busy === f.target ? t("Preparing the zip…") : tx(f.label)}
            </button>
          ))}
          </div>
        </section>

        <div className="border-t border-line"><DevStatusSection /></div>

        {measured && <Measurements m={measured} />}

        <section className="border-t border-line p-3">
          <div className="mb-2 flex items-center">
            <h3 className={`${cls.sectionTitle} flex items-center gap-1.5`}><DevIcon name="terminal" size={12} />{t("From the terminal")}</h3>
            <span className="ml-auto" />
            <CopyButton text={() => shipScript(steps)} label={t("Copy all")} />
          </div>
          <ol className="flex flex-col gap-2.5">
            {steps.map((s, i) => (
              <li key={s.id}>
                <p className="mb-1 flex items-baseline gap-1.5 text-[12px]">
                  <span className="font-semibold tabular-nums text-fg-subtle">{i + 1}</span>
                  <span className="font-medium text-fg">{tx(s.title)}</span>
                </p>
                <Cmd command={s.command} />
                <p className="mt-0.5 text-[11px] leading-snug text-fg-subtle">{tx(s.hint)}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="border-t border-line p-3">
          <div className="mb-2 flex items-center">
            <h3 className={`${cls.sectionTitle} flex items-center gap-1.5`}><DevIcon name="robot" size={12} />{t("For agents")}</h3>
            <span className="ml-auto" />
            <CopyButton text={AGENT_PROMPT} label={t("Copy the instructions")} />
          </div>
          <ul className="flex flex-col gap-1">
            {AGENT_TOOLS.map((tool) => (
              <li key={tool.name} className="flex items-center gap-1 rounded-md bg-surface-2 py-1 pl-2 pr-1 ring-1 ring-inset ring-line">
                <div className="min-w-0 flex-1">
                  <code className="font-mono text-[12px] text-fg">{tool.name}</code>
                  <p className="text-[11px] leading-snug text-fg-subtle">{tx(tool.hint)}</p>
                </div>
                <CopyButton text={tool.name} iconOnly label={t("Copy {name}", { name: tool.name })} />
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] leading-snug text-fg-subtle">
            {cliBefore}<code className="font-mono text-fg-muted">opendesigner flow tasks -doc …</code>{cliAfter}
          </p>
        </section>
      </div>
    </div>
  );
}
