import { memo, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useScrollFade } from "@/shared/hooks/useScrollFade";
import { Button as RacButton, Radio, RadioGroup, ToggleButton } from "react-aria-components";
import { useScene } from "@/store/store";
import { isInDialog, isTextField } from "@/tools/toolManager";
import { useFlowAnalysis } from "@/flow/analysis";
import { screenOf } from "@/flow/screens";
import {
  fileForNode, groupFiles, isBinaryPath, nodeIdOfFile, refreshCode, textOf, useCodeExport, useCodegen,
  type CodeFile, type CodeTarget,
} from "@/dev/codegen";
import { highlight, langOf, type TokenKind } from "@/dev/highlight";
import { PREVIEW_MARK, PREVIEW_MSG, PREVIEW_PICK, previewDoc, resolvePreviewHref } from "@/dev/preview";
import { useT } from "@/i18n";
import { Badge, Button, EmptyState, Icon } from "@/ui/ds";
import { SEGMENT, SEGMENTED_TRACK } from "@/ui/ds/flow-parts";
import { DevIcon } from "@/ui/ds/dev-parts";
import { CopyButton } from "@/ui/dev/CopyButton";
import { PipelineStepper } from "@/ui/dev/PipelineStepper";
import { selectScreen, useReadiness } from "@/ui/dev/useReadiness";
import { linesOfNode, nodeAtLine, type LineRange } from "@/features/dev-mode/components/organisms/CodeWorkbench/nodeLines";

// THE CODE VIEW (center of Develop): tree of generated files, read-only
// code with highlighting, and -- on request -- a preview of the same
// screen (HTML target) in an iframe alongside, to compare design and output.
//
// The code comes from the server (ExportCode, dev/codegen.ts): here it is only shown. The
// screen selected in the document selects its file and vice versa (a screen's
// file carries `data-node-id` = the frame's id).

const TOKEN_CLS: Record<TokenKind, string> = {
  plain: "",
  kw: "text-flow",
  str: "text-ok",
  com: "italic text-fg-subtle",
  tag: "text-accent",
  attr: "text-warn",
  num: "text-warn",
  fn: "text-accent",
  type: "font-medium text-fg",
};

// A very long file is not mounted all at once (tens of thousands of <span>):
// the first lines right away, the rest on request.
const MAX_LINES = 1500;

const TARGETS: readonly { id: CodeTarget; label: string }[] = [
  { id: "react", label: "React + Tailwind" },
  { id: "html", label: "HTML" },
  { id: "swiftui", label: "SwiftUI" },
  { id: "compose", label: "Compose" },
  { id: "leptos", label: "Leptos (Rust)" },
];

// --- file tree ---------------------------------------------------------------

function FileTree({
  files, target, selected, onPick,
}: { files: readonly CodeFile[]; target: CodeTarget; selected: string; onPick: (f: CodeFile) => void }) {
  const groups = useMemo(() => groupFiles(files, target), [files, target]);
  const { t, tx } = useT();
  return (
    <nav aria-label={t("Generated files")} className="relative flex min-h-0 w-52 shrink-0 flex-col overflow-y-auto border-r border-line bg-surface-2 pb-16 pt-1 max-sm:h-1/4 max-sm:w-full max-sm:border-b max-sm:border-r-0 max-sm:pb-1">
      {groups.map((g) => (
        <section key={g.id} aria-label={tx(g.label)} className="pb-1">
          <h3 className="flex h-6 items-center gap-1.5 px-3 text-[11px] font-semibold uppercase tracking-[0.06em] text-fg-subtle">
            <DevIcon name="folder" size={12} />
            {tx(g.label)}
            <span className="font-normal tabular-nums">{g.files.length}</span>
          </h3>
          {g.files.map((f) => {
            const on = f.path === selected;
            const name = f.path.slice(f.path.lastIndexOf("/") + 1);
            return (
              <RacButton
                key={f.path}
                onPress={() => onPick(f)}
                aria-current={on ? "true" : undefined}
                aria-label={f.path}
                className={`flex h-7 w-full items-center gap-1.5 px-3 text-left text-[13px] outline-none ` +
                  `focus-visible:shadow-[var(--ring)] ${on ? "bg-accent-soft font-medium text-accent" : "text-fg-muted hover:bg-surface-3 hover:text-fg"}`}
              >
                <DevIcon name="file" size={13} className="shrink-0 opacity-70" />
                <span className="truncate" title={f.path}>{name}</span>
              </RacButton>
            );
          })}
        </section>
      ))}
    </nav>
  );
}

// The height of a line of code and the room over the first one (leading-5, py-2).
const LINE_H = 20, CODE_PAD = 8;

// --- code --------------------------------------------------------------------

const CodeLines = memo(function CodeLines({ file, showAll, from, to }: { file: CodeFile; showAll: boolean } & Partial<LineRange>) {
  const text = textOf(file);
  const lines = useMemo(() => highlight(text, langOf(file.path)), [text, file.path]);
  const shown = showAll ? lines : lines.slice(0, MAX_LINES);
  const gutter = useMemo(() => shown.map((_, i) => i + 1).join("\n"), [shown.length]);
  return (
    <div className="relative flex min-w-max font-mono text-[12px] leading-5">
      {from !== undefined && to !== undefined && (
        <div aria-hidden="true" data-testid="code-selected" className="absolute inset-x-0 bg-accent-soft"
          style={{ top: CODE_PAD + from * LINE_H, height: (to - from + 1) * LINE_H }} />
      )}
      <pre aria-hidden="true" className="sticky left-0 z-[1] select-none bg-surface py-2 pl-3 pr-3 text-right text-fg-subtle tabular-nums">{gutter}</pre>
      <pre className="relative py-2 pr-6 text-fg" data-testid="code-text">
        <code>
          {shown.map((line, i) => (
            <span key={i}>
              {line.map((t, j) => (t.k === "plain" ? t.s : <span key={j} className={TOKEN_CLS[t.k]}>{t.s}</span>))}
              {"\n"}
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
});

/** Selects the node of a generated element. Inside an instance the id is a path, "instance/child": the instance is what the document has. */
function selectGenerated(id: string | null): void {
  const { scene } = useScene.getState();
  const node = id?.split("/").find((x) => scene?.nodes.has(x));
  if (scene && node) selectScreen(scene, node);
}

/** `nodeId`: what is selected inside the screen. Its lines are marked, and brought into view. */
function CodeView({ file, nodeId }: { file: CodeFile; nodeId: string | null }) {
  const [showAll, setShowAll] = useState(false);
  const { t, tn } = useT();
  useEffect(() => setShowAll(false), [file.path]);
  const binary = isBinaryPath(file.path);
  const text = binary ? "" : textOf(file);
  const total = useMemo(() => (binary ? 0 : text.split("\n").length), [binary, text]);
  // Ctrl/Cmd+A takes the file on screen, all of it: a long one is opened in full first, so what is copied
  // next is never a cut file. A text field or a dialog keeps its own.
  const code = useRef<HTMLDivElement>(null);
  const lines = useMemo(() => (nodeId && !binary ? linesOfNode(text, nodeId) : null), [nodeId, binary, text]);
  const from = lines?.from, to = lines?.to;
  useEffect(() => {
    if (from === undefined) return;
    if (from >= MAX_LINES) flushSync(() => setShowAll(true));
    const box = code.current;
    if (!box) return;
    const top = CODE_PAD + from * LINE_H;
    if (top < box.scrollTop || top + 3 * LINE_H > box.scrollTop + box.clientHeight) box.scrollTop = Math.max(0, top - box.clientHeight / 3);
  }, [nodeId, file.path, from]);
  useEffect(() => {
    if (binary) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "a" || isTextField(e.target) || isInDialog(e.target)) return;
      e.preventDefault();
      flushSync(() => setShowAll(true));
      const lines = code.current?.querySelector("code");
      if (lines) window.getSelection()?.selectAllChildren(lines);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [binary]);
  // A click on the code selects its element, whose measures and annotations show in the panel. Not a drag, which
  // selects text to copy; and not the second click of two, which takes a word.
  const selectAt = (e: React.MouseEvent<HTMLDivElement>) => {
    const pre = code.current?.querySelector("code");
    if (!pre || e.detail > 1 || !window.getSelection()?.isCollapsed) return;
    selectGenerated(nodeAtLine(text, Math.floor((e.clientY - pre.getBoundingClientRect().top) / LINE_H)));
  };
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-line px-3">
        <span className="min-w-0 truncate font-mono text-[12px] text-fg-muted" title={file.path}>{file.path}</span>
        {!binary && <span className="shrink-0 whitespace-nowrap text-[11px] tabular-nums text-fg-subtle">{tn("{n} lines", total)}</span>}
        <span className="ml-auto" />
        {!binary && <CopyButton text={text} label={t("Copy the code")} doneLabel={t("Copied")} />}
      </div>
      <div ref={code} onClick={binary ? undefined : selectAt} className="relative min-h-0 flex-1 overflow-auto bg-surface pb-16" tabIndex={0} role="region" aria-label={t("Code of {path}", { path: file.path })}>
        {binary ? (
          <EmptyState icon="image" title={t("Binary file")} hint={t("{size} KB: it goes into the zip, it is not shown here.", { size: (file.bytes.length / 1024).toFixed(1) })} />
        ) : (
          <>
            <CodeLines file={file} showAll={showAll} from={from} to={to} />
            {!showAll && total > MAX_LINES && (
              <div className="border-t border-line p-2 text-center">
                <Button variant="secondary" onPress={() => setShowAll(true)}>{t("Show all {n} lines", { n: total })}</Button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// --- preview -----------------------------------------------------------------

function Preview({ files, path, nodeId, onNavigate }: { files: readonly CodeFile[]; path: string | null; nodeId: string | null; onNavigate: (path: string) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const doc = useMemo(() => (path ? previewDoc(files, path) : null), [files, path]);
  const { t } = useT();
  // The screen at its own width, made smaller to fit beside the code: cut on the right, half of it was out of sight.
  const shown = path ? files.find((f) => f.path === path) : undefined;
  const width = useScene((s) => s.scene?.nodes.get((shown && nodeIdOfFile(shown)) ?? "")?.width ?? 0);
  const area = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useEffect(() => {
    const el = area.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setRoom(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const scale = width > 0 && room > 0 ? Math.min(1, room / width) : 1;
  // A click on a link inside the screen asks the parent to show the other one.
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const said = e.data as Record<string, unknown> | null;
      if (typeof said?.[PREVIEW_PICK] === "string") return selectGenerated(said[PREVIEW_PICK]);
      const href = said?.[PREVIEW_MSG];
      if (typeof href !== "string") return;
      const to = resolvePreviewHref(files, href);
      if (to) onNavigate(to);
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [files, onNavigate]);
  // The frame is sandboxed, so it has no origin to address.
  const mark = () => frame.current?.contentWindow?.postMessage({ [PREVIEW_MARK]: nodeId ?? "" }, "*");
  useEffect(() => { mark(); }, [nodeId]);
  return (
    <section aria-label={t("Preview")} className="flex min-h-0 min-w-0 flex-1 flex-col border-l border-line bg-canvas max-sm:border-l-0 max-sm:border-t">
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-line bg-surface px-3">
        <Icon name="eye" size={13} className="text-fg-subtle" />
        <span className="text-[12px] font-medium text-fg-muted">{t("Preview")}</span>
        {path && <span className="min-w-0 truncate font-mono text-[11px] text-fg-subtle">{path}</span>}
      </div>
      <div className="relative min-h-0 flex-1 overflow-auto p-3">
        <div ref={area} className="relative h-full min-h-[320px] overflow-hidden">
        {doc ? (
          <iframe
            ref={frame}
            onLoad={mark}
            title={t("Preview of the generated screen")}
            srcDoc={doc}
            sandbox="allow-scripts"
            // `light`: the generated screen has its own background and must not inherit the editor theme.
            style={{ colorScheme: "light", ...(scale < 1 ? { width, height: `${100 / scale}%`, transform: `scale(${scale})` } : {}) }}
            className="h-full w-full max-w-none origin-top-left rounded-md shadow-sm"
          />
        ) : (
          <EmptyState icon="eye" title={t("No screen to show")} hint={t("Select a screen or wait for generation.")} />
        )}
        </div>
      </div>
    </section>
  );
}

// --- the view ----------------------------------------------------------------

const PREVIEW_KEY = "od.devPreview";
const TARGET_KEY = "od.devTarget";

function readStored<T extends string>(key: string, ok: readonly T[], dflt: T): T {
  try {
    const v = localStorage.getItem(key) as T | null;
    return v && ok.includes(v) ? v : dflt;
  } catch { return dflt; }
}
function store(key: string, v: string): void {
  try { localStorage.setItem(key, v); } catch { /* no storage */ }
}

export function CodeWorkbench() {
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  const readiness = useReadiness();
  const { t, tn } = useT();
  const [target, setTargetState] = useState<CodeTarget>(() => readStored(TARGET_KEY, ["react", "html", "swiftui", "compose", "leptos"] as const, "react"));
  const [preview, setPreviewState] = useState(() => readStored(PREVIEW_KEY, ["on", "off"] as const, "off") === "on");
  const setTarget = (v: CodeTarget) => { setTargetState(v); store(TARGET_KEY, v); };
  const setPreview = (v: boolean) => { setPreviewState(v); store(PREVIEW_KEY, v ? "on" : "off"); };

  // Mounted ONLY in Develop mode (App): this is where flow analysis (for the checklist)
  // and code generation are switched on. On unmount they stop
  // and cancel the in-flight request -- outside Develop no work is done.
  useFlowAnalysis(true);
  useCodeExport(true, preview ? [target, "html"] : [target]);

  const code = useCodegen((s) => s.byTarget[target]);
  const html = useCodegen((s) => s.byTarget.html);
  const files = code.docId === scene?.id ? code.files : EMPTY_FILES;
  const htmlFiles = html.docId === scene?.id ? html.files : EMPTY_FILES;

  // The screen selected in the document (the top-level ancestor-or-self).
  const screenId = useMemo(() => {
    if (!scene || selection.length === 0) return null;
    return screenOf(scene, selection[0])?.id ?? null;
  }, [scene, selection]);

  const inScreen = selection.length > 0 && selection[0] !== screenId ? selection[0] : null;

  // The manually chosen file holds until the selection in the document changes.
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => setPicked(null), [screenId]);
  const effective = useMemo<CodeFile | null>(() => {
    const manual = picked ? files.find((f) => f.path === picked) : undefined;
    if (manual) return manual;
    const forScreen = screenId ? fileForNode(files, target, screenId) : undefined;
    if (forScreen) return forScreen;
    return groupFiles(files, target)[0]?.files[0] ?? null;
  }, [files, picked, screenId, target]);

  const pick = (f: CodeFile) => {
    setPicked(f.path);
    // A screen file also selects the screen in the document: design and code stay aligned.
    const id = nodeIdOfFile(f);
    if (scene && id && scene.nodes.has(id)) {
      const sc = screenOf(scene, id);
      if (sc && sc.id === id) selectScreen(scene, id);
    }
  };

  // Preview: the selected screen's HTML file (navigable via links), otherwise index.html.
  const [navPath, setNavPath] = useState<string | null>(null);
  useEffect(() => setNavPath(null), [screenId]);
  const previewPath = useMemo(() => {
    if (!preview) return null;
    if (navPath && htmlFiles.some((f) => f.path === navPath)) return navPath;
    const f = screenId ? fileForNode(htmlFiles, "html", screenId) : undefined;
    return f?.path ?? htmlFiles.find((x) => x.path === "index.html")?.path ?? htmlFiles.find((x) => x.path.endsWith(".html"))?.path ?? null;
  }, [preview, navPath, htmlFiles, screenId]);
  const onNavigate = (p: string) => {
    setNavPath(p);
    const f = htmlFiles.find((x) => x.path === p);
    const id = f ? nodeIdOfFile(f) : null;
    if (scene && id && scene.nodes.has(id)) selectScreen(scene, id);
  };

  const noScreens = !!readiness && readiness.screens.length === 0;
  const loading = code.status === "loading";
  const bar = useScrollFade<HTMLDivElement>([]);

  return (
    <div className="absolute inset-0 z-10 flex flex-col bg-surface" data-testid="code-workbench">
      <div className="@container flex h-10 shrink-0 items-center gap-3 border-b border-line px-2">
      {/* Narrow, the steps and the targets scroll sideways, and the side with more fades. Preview stays put: it was
          the last of the row, and on an ordinary laptop nobody saw there was one. */}
      <div ref={bar.ref} style={bar.style} className="relative flex h-full min-w-0 flex-1 items-center gap-3 overflow-x-auto">
        <PipelineStepper />
        <span className="ml-auto" />
        {loading && <span className="flex items-center gap-1.5 text-[12px] text-fg-subtle" role="status"><Icon name="rotate" size={12} className="animate-spin" />{t("Generating the code…")}</span>}
        {code.warnings.length > 0 && !loading && <Badge tone="warn">{tn("{n} warnings", code.warnings.length)}</Badge>}
        <RadioGroup aria-label={t("Target")} orientation="horizontal" value={target} onChange={(v) => setTarget(v as CodeTarget)} className={`${SEGMENTED_TRACK} shrink-0 whitespace-nowrap`}>
          {TARGETS.map((x) => (
            <Radio key={x.id} value={x.id} className={SEGMENT}>{x.label}</Radio>
          ))}
        </RadioGroup>
      </div>
        <ToggleButton
          isSelected={preview}
          onChange={setPreview}
          aria-label={t("Preview")}
          className={({ isSelected }) =>
            `flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-[13px] font-medium outline-none focus-visible:shadow-[var(--ring)] ` +
            (isSelected ? "bg-accent text-accent-fg" : "bg-surface-2 text-fg-muted hover:bg-surface-3 hover:text-fg")
          }
        >
          <DevIcon name="split" size={14} />
          {t("Preview")}
        </ToggleButton>
      </div>

      {code.warnings.length > 0 && <Warnings items={code.warnings} />}

      {/* On a phone the files go above the code: beside it they took half the screen, and the Copy button was cut. */}
      <div className="flex min-h-0 flex-1 max-sm:flex-col">
        {noScreens && files.length === 0 ? (
          <div className="flex flex-1 items-center justify-center">
            <EmptyState icon="code" title={t("Nothing to export yet")} hint={t("Draw at least one screen (a frame): the code appears here, and updates as you work.")} />
          </div>
        ) : code.status === "error" && files.length === 0 ? (
          <div className="flex flex-1 items-center justify-center">
            <EmptyState
              icon="warning"
              title={t("Cannot generate the code")}
              hint={code.error ?? undefined}
              action={<Button variant="secondary" icon="rotate" onPress={() => void refreshCode(target)}>{t("Retry")}</Button>}
            />
          </div>
        ) : files.length === 0 ? (
          <div className="flex flex-1 items-center justify-center text-[13px] text-fg-subtle" role="status">{t("Generating the code…")}</div>
        ) : (
          <>
            <FileTree files={files} target={target} selected={effective?.path ?? ""} onPick={pick} />
            {effective && <CodeView file={effective} nodeId={inScreen} />}
            {preview && <Preview files={htmlFiles} path={previewPath} nodeId={inScreen} onNavigate={onNavigate} />}
          </>
        )}
      </div>
      {code.status === "error" && files.length > 0 && (
        <div role="alert" className="flex items-center gap-2 border-t border-line bg-danger-soft px-3 py-1 text-[12px] text-danger">
          <Icon name="warning" size={13} />
          {t("Update failed ({error}): the last generated version is shown.", { error: code.error ?? "" })}
          <Button variant="ghost" className="ml-auto h-6 text-danger" onPress={() => void refreshCode(target)}>{t("Retry")}</Button>
        </div>
      )}
    </div>
  );
}

const EMPTY_FILES: CodeFile[] = [];

function Warnings({ items }: { items: readonly string[] }) {
  const [open, setOpen] = useState(false);
  const { tn } = useT();
  return (
    <div className="shrink-0 border-b border-line bg-warn-soft text-[12px] text-warn">
      <RacButton onPress={() => setOpen(!open)} aria-expanded={open} className="flex h-6 w-full items-center gap-1.5 px-3 text-left font-medium outline-none focus-visible:shadow-[var(--ring)]">
        <Icon name={open ? "chevronDown" : "chevronRight"} size={11} />
        {tn("The generator reported {n} approximations", items.length)}
      </RacButton>
      {open && <ul className="max-h-24 list-disc overflow-y-auto pb-1.5 pl-8 pr-3">{items.map((w, i) => <li key={i}>{w}</li>)}</ul>}
    </div>
  );
}
