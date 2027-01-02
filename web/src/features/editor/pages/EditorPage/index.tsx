import { useHeldWhilePressed } from "@/shared/hooks/heldWhilePressed";
import { useSettleFieldOnPress } from "@/shared/hooks/settleField";
import { withoutTyped } from "@/canvas/typingGround";
import { placeSheets, sheetRects } from "@/renderer/paper";
import { uuid } from "@/shared/uuid";
import { effectiveGuides, isLeftPage } from "@/store/masters";
import { useEffect, useMemo, useRef, useState } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import { Tab, TabList, TabPanel, Tabs } from "react-aria-components";
import { Banner, Icon } from "@/ui/ds";
import { translator, useT } from "@/i18n";
import { ToolDock } from "@/ui/shell/ToolDock";
import { ControlBar } from "@/ui/shell/ControlPanel";
import { useZoomShortcuts } from "@/canvas/zoomCommands";
import { useGuidesView } from "@/store/guidesView";
import { facingPartner, partnerSheet, pointOnFacingPage, useSpreadView } from "@/store/spread";
import { StatusBar } from "@/ui/shell/StatusBar";
import { PagesList } from "@/ui/shell/PagesList";
import { ModeTabs } from "@/ui/shell/ModeTabs";
import { ShareHeader } from "@/ui/shell/ShareHeader";
import { useFindDialog, useVariablesDialog } from "@/store/dialogs";
import { attachTextDrafts } from "@/store/textDraft";
import { isNetworkFailure } from "@/store/networkError";
import { ActionsPalette } from "@/ui/shell/ActionsPalette";
import { buildPaletteActions } from "@/ui/shell/paletteActions";
import { StylesPanel } from "@/ui/shell/StylesPanel";
import { PreflightPanel } from "@/ui/shell/PreflightPanel";
import { useDock, type DockTab } from "@/store/dock";
import { ISLAND_CLS, TopBar } from "@/ui/shell/TopBar";
import { showLeftTab, usePanels, type LeftTab } from "@/ui/shell/panels";
import { SyncClient } from "@/rpc/syncClient";
import { JobsClient } from "@/rpc/jobs";
import { PresenceClient } from "@/rpc/presence";
import { usePresence, loadNickname } from "@/store/presence";
import { useIntents, workingOn } from "@/store/intents";
import type { Camera } from "@/canvas/camera";
import { framesAgain, PageCameras, untouched } from "@/canvas/pageView";
import { captureLinkToken, useAccess, canComment, canWrite, type Role } from "@/rpc/access";
import { docClient } from "@/rpc/client";
import { useFacilitation, tally } from "@/store/facilitation";
import { FacilitationBar } from "@/ui/FacilitationBar";
import { drawLayoutDrop, drawPeers, drawVotes } from "@/renderer/peersRenderer";
import { drawCommentPins } from "@/renderer/commentsRenderer";
import { draftWorld, pinsOf } from "@/comments/pins";
import { useCommentsUi } from "@/store/commentsUi";
import { addScreen } from "@/tools/addScreen";
import { commentTool, withCommentPins } from "@/tools/commentTool";
import { CommentsPanel } from "@/ui/CommentsPanel";
import { PresenceBar } from "@/ui/PresenceBar";
import { useScene } from "@/store/store";
import type { SceneState } from "@/store/types";
import { resizeCanvasToDisplaySize } from "@/renderer/canvasRenderer";
import { attachImageRecovery, imageCache } from "@/renderer/imageCache";
import { SETTLE_MS } from "@/renderer/layerCache";
import { SceneSurface } from "@/renderer/sceneSurface";
import { useRenderer } from "@/store/rendererChoice";
import { onFxFileLoaded } from "@/animation/fx/files";
import { onAudioLoaded } from "@/animation/audio/library";
import { arePieces } from "@/store/booleans";
import { seenScene } from "@/store/variables";
import { drawOverlay, drawNodeEdit } from "@/renderer/overlayRenderer";
import { editable } from "@/vector/editOps";
import { drawFoundText, useFoundText } from "@/renderer/foundText";
import { useSheetPreview, withSheetPreview } from "@/store/sheetPreview";
import { drawBuilderPreview, drawWidthEdit } from "@/renderer/vectorToolsOverlay";
import { screenToWorld } from "@/canvas/camera";
import { isInDialog, attachTools, eventToCanvasPoint, isTypingField, isUntouchedField } from "@/tools/toolManager";
import { attachClipboardShortcuts } from "@/tools/clipboard";
import { renameSelected } from "@/ui/shell/renameSelected";
import { attachImageDrop } from "@/tools/imageDrop";
import { HOME_TEMPLATES_PATH, docIdFromHash } from "@/home/route";
import { useAppNavigate } from "@/home/nav";
import { useRouteDocId } from "@/home/DocIdContext";
import { DocUnavailable } from "@/home/DocUnavailable";
import { CanvasOnboarding } from "@/home/CanvasOnboarding";
import { TextEditorOverlay } from "@/ui/TextEditorOverlay";
import { LayersPanel } from "@/ui/LayersPanel";
import { ComponentsPanel } from "@/ui/ComponentsPanel";
import { PagesPanel } from "@/ui/PagesPanel";
import { PropertiesPanel } from "@/ui/PropertiesPanel";
import { ScreenSizes } from "@features/editor/components/molecules/ScreenSizes";
import { FlowPanel } from "@/ui/FlowPanel";
import { TransitionProperties } from "@features/editor/components/organisms/TransitionProperties";
import { ScreenMetaEditor } from "@/ui/ScreenMetaEditor";
import { PrototypePlayer } from "@/ui/PrototypePlayer";
import { ReadinessPanel } from "@/ui/dev/ReadinessPanel";
import { CodeWorkbench } from "@/ui/dev/CodeWorkbench";
import { ShipPanel } from "@/ui/dev/ShipPanel";
import { TimelinePanel } from "@/ui/timeline/TimelinePanel";
import { useTimeline } from "@/animation/timelineStore";
import { posedScene } from "@/animation/posedScene";
import { verticalOf } from "@/store/docSettings";
import { modeFor, verticalDef } from "@/verticals";
import { attachTimelineShortcuts } from "@/ui/timeline/shortcuts";
import { resolveFlow, useFlowUi, type EditorMode } from "@/store/flowUi";
import { drawFlows } from "@/renderer/flowRenderer";
import type { Tool, ToolContext, ToolId } from "@/tools/types";
import { pickTarget, selectTool } from "@/tools/selectTool";
import { ContextMenuHost } from "@/ui/ContextMenu";
import { openContextMenu } from "@/ui/contextMenuItems";
import { rectTool } from "@/tools/rectTool";
import { frameTool } from "@/tools/frameTool";
import { ellipseTool } from "@/tools/ellipseTool";
import { polygonTool } from "@/tools/polygonTool";
import { starTool } from "@/tools/starTool";
import { textTool } from "@/tools/textTool";
import { penTool } from "@/tools/penTool";
import { handTool } from "@/tools/handTool";
import { connectTool } from "@/tools/connectTool";
import { linkTool } from "@/tools/linkTool";
import { stickyTool } from "@/tools/stickyTool";
import { voteTool } from "@/tools/voteTool";
import { nodeTool } from "@/tools/nodeTool";
import { widthTool } from "@/tools/widthTool";
import { builderTool } from "@/tools/builderTool";
import { withFlowArrows } from "@/tools/flowSelect";

// Registry of the available tools: the toolbar picks a key, attachTools
// routes events to the matching tool.
//
// Exported (with TOOL_LABELS) because they are the ONLY point where a ToolId
// becomes truly reachable: an entry in TOOL_LABELS without its entry
// here would silently fall back to selectTool (see the `?? selectTool` further
// below), that is a button that does not do what it says. It is an invariant, and
// as such it has a test (App.test.tsx) instead of a convention kept in memory.
export const TOOLS: Partial<Record<ToolId, Tool>> = {
  // In Flows mode the click first looks for an arrow (tools/flowSelect.ts); in
  // Design the wrapper delegates without changing anything.
  // Comment pins are on top of everything, so a click asks them first.
  select: withCommentPins(withFlowArrows(selectTool)),
  connect: connectTool,
  frame: frameTool,
  rect: rectTool,
  ellipse: ellipseTool,
  polygon: polygonTool,
  star: starTool,
  text: textTool,
  pen: penTool,
  hand: handTool,
  comment: commentTool,
  sticky: stickyTool,
  link: linkTool,
  vote: voteTool,
  node: nodeTool,
  width: widthTool,
  builder: builderTool,
};

export const TOOL_LABELS: { id: ToolId; label: string }[] = [
  { id: "select", label: "Select" },
  { id: "connect", label: "Connect" },
  { id: "sticky", label: "Sticky note" },
  { id: "link", label: "Link" },
  { id: "vote", label: "Vote" },
  { id: "frame", label: "Frame" },
  { id: "rect", label: "Rectangle" },
  { id: "ellipse", label: "Ellipse" },
  { id: "polygon", label: "Polygon" },
  { id: "star", label: "Star" },
  { id: "text", label: "Text" },
  { id: "pen", label: "Pen" },
  { id: "node", label: "Node" },
  { id: "width", label: "Variable width" },
  { id: "builder", label: "Shape builder" },
  { id: "hand", label: "Hand" },
  { id: "comment", label: "Comment" },
];

// The tools that make sense in Flows mode: flows do not draw, they
// connect the screens that already exist. "Connect" exists ONLY there.
const FLOW_TOOL_IDS: readonly ToolId[] = ["select", "connect", "hand"];
// In Develop the canvas is read-only: you look, you do not draw.
const DEV_TOOL_IDS: readonly ToolId[] = ["select", "hand"];
// The Board: notes, text, arrows and free drawing on an infinite page; no frames, no shapes of a layout.
const BOARD_TOOL_IDS: readonly ToolId[] = ["select", "sticky", "text", "link", "vote", "pen", "node", "hand", "comment"];
// Only the Board has these two.
const BOARD_ONLY: readonly ToolId[] = ["sticky", "link", "vote"];
function toolIdsOf(mode: EditorMode): readonly ToolId[] | null {
  return mode === "flows" ? FLOW_TOOL_IDS : mode === "dev" ? DEV_TOOL_IDS : mode === "board" ? BOARD_TOOL_IDS : null;
}
// Which tools the toolbar shows in a mode: in Design all except
// "Connect", in Flows and in Develop only those listed above.
export function toolsForMode(mode: EditorMode, role: Role | null = null): { id: ToolId; label: string }[] {
  const ids = toolIdsOf(mode);
  const inMode = TOOL_LABELS.filter((t) => (ids ? ids.includes(t.id) : t.id !== "connect" && !BOARD_ONLY.includes(t.id)));
  // A link that cannot edit gets the tools that do not edit (the server refuses the rest anyway).
  if (canWrite(role)) return inMode;
  const allowed: readonly ToolId[] = canComment(role) ? ["select", "hand", "comment", "vote"] : ["select", "hand", "vote"];
  return inMode.filter((t) => allowed.includes(t.id));
}

const CLIENT_ID = uuid();
const DOC_KEY = "opendesigner.docId";

// The document is chosen from the link: `/doc/<id>` (the router hands the id over
// through DocIdContext; the old `#doc=<id>` hash is still understood). It is what lets another
// computer on the same network enter the SAME document instead of
// creating its own (localStorage is per-browser, so alone it is not enough).
// A malformed id is ignored: HubFor would reject it anyway.
// The parsing lives in home/route.ts (the Root uses it to choose between Home and
// editor); here it is re-exported because it has always been an export of this module.
export { docIdFromHash };

// A text field (input/textarea/contentEditable): Ctrl/Cmd+Z inside it is
// the field's own business (undoing the typing), not the scene's --
// it will be needed in M1b when the first editable field arrives (text, properties).
// Duck-typing on the target as in tools/toolManager.ts::swallowsSpace: same
// reason, tests can pass events without a real HTMLElement.
function isTextField(target: EventTarget | null): boolean {
  const el = target as { tagName?: string; isContentEditable?: boolean } | null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName?.toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

const NOTICE_CLS = "pointer-events-auto max-w-2xl overflow-hidden rounded-lg shadow-pop";

export function App() {
  const routeDocId = useRouteDocId();
  const navigate = useAppNavigate();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const paperRef = useRef<HTMLDivElement>(null);
  // The renderer's WebGL canvas on GPU, BELOW the 2D one (which stays on top because
  // it receives events): see renderer/sceneSurface.ts.
  const glRef = useRef<HTMLCanvasElement>(null);
  // The manager reads the active tool from a ref: attachTools is wired
  // only once at mount, so it must not depend on the closure's identity.
  const toolRef = useRef<ToolId>("select");
  // The nickname lives in a ref as well as in state: the bootstrap starts
  // only once and must read the CURRENT one when it opens presence.
  const [nickname, setNickname] = useState(loadNickname);
  // The left panel's tab. The comment tool brings Comments to the front (revealRequested), and
  // opens the left panel if it was closed.
  const leftTab = usePanels((p) => p.leftTab);
  const setLeftTab = usePanels((p) => p.setLeftTab);
  // It is shared so that the palette can bring a tab forward, but each document starts from its layers.
  useEffect(() => () => usePanels.getState().setLeftTab("layers"), []);
  // The Publishing workspace has no left panel: its dock (Properties, Pages, Layers, Comments) is on the right.
  useZoomShortcuts();
  useSettleFieldOnPress();
  const dockTab = useDock((d) => d.tab);
  const setDockTab = useDock((d) => d.setTab);
  const reveal = useCommentsUi((c) => c.revealRequested);
  useEffect(() => {
    if (reveal === 0) return;
    setDockTab("comments");
    showLeftTab("comments");
  }, [reveal]);
  const nicknameRef = useRef(nickname);
  const presenceRef = useRef<PresenceClient | null>(null);
  const [toolId, setToolId] = useState<ToolId>("select");
  // A page with a size is a sheet of paper: the sizes of screens and posts are for an open page.
  const sheet = useScene((s) => !!s.scene?.pages.find((p) => p.id === s.currentPageId)?.width);
  // The document does not open (it does not exist): in place of the editor, a card with "Back to Home".
  const [docError, setDocError] = useState<{ notFound: boolean; denied?: boolean; revoked?: boolean; message: string } | null>(null);
  // The mode (Design | Flows) and the prototype: view state in useFlowUi.
  const mode = useFlowUi((st) => st.mode);
  const presenting = useFlowUi((st) => st.presenting);
  const role = useAccess((st) => st.role);
  // Changes the active tool: the ref is read by the tool manager, the state by the toolbar.
  const chooseTool = (id: ToolId) => {
    toolRef.current = id;
    setToolId(id);
    useScene.getState().enterNodeEdit(id === "node");
    useScene.getState().enterWidthEdit(id === "width");
  };
  // An op rejected by the server is undone locally (the optimistic change
  // disappears from the canvas, see store/store.ts::rejectPending). A
  // SILENT rollback is almost worse than no rollback: here is the only place
  // where the user can understand why the rectangle they just drew vanished.
  // Subscriptions with a selector: the rest of the UI does not redraw on every op.
  const lastError = useScene((s) => s.lastError);
  const clearError = useScene((s) => s.clearError);
  // The opposite of lastError: a change given up for lost that turned out
  // to be saved (store.ts: rollback revocation). It must be said, and said in a
  // DIFFERENT banner -- announcing it in the red one, under the text "change
  // not saved and rolled back", would be the second lie after the first.
  const notice = useScene((s) => s.notice);
  const clearNotice = useScene((s) => s.clearNotice);
  // The connection status (store.ts::ConnectionStatus) and its why. It is not
  // dismissible like lastError: the condition does not pass because the user closes
  // a notice, and while it lasts the changes stay optimistic -- they must be able to know it
  // BEFORE continuing to work, not at the next reload.
  const connection = useScene((s) => s.connection);
  const syncError = useScene((s) => s.syncError);
  // The node being written (turned on by textTool at creation and by selectTool's
  // double click). It is the ONLY point where the editing field
  // becomes reachable by the user: without this line TextEditorOverlay is
  // compiled code that nobody mounts, and text can be created but not
  // written. A selector, so the app redraws only when entering or
  // leaving editing.
  const editingNodeId = useScene((s) => s.editingNodeId);

  // bootstrap: document + SyncClient + tools
  useEffect(() => {
    let cleanup = () => {};
    let cancelled = false;
    // The client must be kept HERE and not inside the async: the cleanup must be able to
    // stop it even when the unmount arrives while the bootstrap is still
    // halfway. Without stop(), StrictMode (main.tsx) leaves an orphan subscription
    // for the whole session: two streams on the server and every remote record
    // applied twice in the same store.
    let sync: SyncClient | null = null;

    (async () => {
      try {
        // The link wins over localStorage: whoever receives an invite wants THAT
        // document, not the last one they had opened. The editor NO longer creates
        // documents on its own: the Root (home/Root.tsx) mounts it only with a
        // `/doc/<id>` route, and documents are born from Home. Without an id (never in
        // production) it is an error, not a surprise empty document.
        const docId = routeDocId ?? docIdFromHash(location.hash) ?? localStorage.getItem(DOC_KEY);
        if (!docId) throw new Error("no document to open");
        localStorage.setItem(DOC_KEY, docId);
        // A protected document is opened from a link (?k=...): take its token before the first request.
        captureLinkToken(docId);
        sync = new SyncClient(docId, CLIENT_ID);
        // Access taken away while the document is open (a revoked link): the same card as opening it without
        // a link, instead of a stale document that silently stops updating.
        sync.onAccessLost = (message) => { if (!cancelled) setDocError({ notFound: false, denied: true, revoked: true, message }); };
        // What this link may do here (the interface hides what the server would refuse). Best effort: no answer means no restriction shown.
        try {
          void docClient.getAccess({ docId }).then((r) => useAccess.getState().setRole(r.role as Role), () => useAccess.getState().setRole(null));
        } catch { useAccess.getState().setRole(null); }
        // Unmounted while we were creating the client: stop it before even
        // opening the document (start() on a stopped client is a no-op).
        if (cancelled) {
          sync.stop();
          return;
        }
        await sync.start();
        // The effect may already have been unmounted (StrictMode in dev, or quick
        // unmount): in that case do not attach listeners nobody will remove.
        if (cancelled) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        // The context is the only bridge between the tools and the rest of the app: store,
        // camera and the sole screen -> world conversion (via canvas/camera.ts).
        const ctx: ToolContext = {
          sync,
          canvas,
          // The scene that is SEEN: with the timeline posed it is the derived one (so
          // what is on screen is dragged, not the base value); otherwise it is
          // the same instance as the store (animation/posedScene.ts). Objects
          // anchored in a text are where the text puts them (seenScene).
          getScene: () => { const s = posedScene(); return s && seenScene(s); },
          getCamera: () => useScene.getState().camera,
          setCamera: (c) => useScene.getState().setCamera(c),
          toWorld: (e) => {
            const p = eventToCanvasPoint(canvas, e);
            return screenToWorld(useScene.getState().camera, p.x, p.y);
          },
          // A creation tool that has drawn its shape hands control back to Select.
          toolDone: () => chooseTool("select"),
          editPoints: () => { if (toolsForMode(useFlowUi.getState().mode, useAccess.getState().role).some((x) => x.id === "node")) chooseTool("node"); },
        };
        // Presence: who else is here, and where my cursor and selection are.
        // It starts after sync.start() because it must never delay the document.
        const presence = new PresenceClient(docId, CLIENT_ID, nicknameRef.current);
        presenceRef.current = presence;
        presence.start();
        // Jobs an agent asks for over MCP that only this editor can make (PDF, EPUB, ...): see rpc/jobs.ts.
        const jobs = new JobsClient(docId, CLIENT_ID);
        jobs.start();
        // With access gone the other streams would only retry against the same refusal, forever, behind the card.
        const told = sync.onAccessLost;
        sync.onAccessLost = (message) => { presence.stop(); jobs.stop(); told?.(message); };
        const onMove = (e: PointerEvent) => {
          const w = ctx.toWorld(e);
          presence.setLocal({ hasCursor: true, cursorX: w.x, cursorY: w.y });
        };
        const onLeave = () => presence.setLocal({ hasCursor: false });
        canvas.addEventListener("pointermove", onMove);
        canvas.addEventListener("pointerleave", onLeave);
        const sendView = () => {
          const st = useScene.getState();
          // The EFFECTIVE page: with currentPageId null the view shows the first.
          presence.setLocal({ selection: st.selection, pageId: st.currentPageId ?? st.scene?.pages[0]?.id ?? "" });
        };
        sendView();
        const unsubView = useScene.subscribe((st, prev) => {
          if (st.selection !== prev.selection || st.currentPageId !== prev.currentPageId) sendView();
        });
        // Facilitation: my dots, timer, chat and reaction, and where my view is (the WORLD point at the
        // center of the canvas, so someone following with another window size sees the same thing).
        const sendFacilitation = () => {
          const f = useFacilitation.getState();
          presence.setLocal({
            chat: f.chat, reaction: f.reaction, emoteSeq: f.emoteSeq, votes: f.votes,
            timerStartedMs: f.timer?.startedMs ?? 0, timerEndMs: f.timer?.endMs ?? 0, timerLabel: f.timer?.label ?? "",
          });
        };
        const sendCamera = () => {
          const cam = useScene.getState().camera;
          const c = screenToWorld(cam, canvas.clientWidth / 2, canvas.clientHeight / 2);
          presence.setLocal({ hasView: true, viewX: c.x, viewY: c.y, viewZoom: cam.zoom });
        };
        sendFacilitation();
        sendCamera();
        const unsubFac = useFacilitation.subscribe(sendFacilitation);
        const unsubCam = useScene.subscribe((st, prev) => { if (st.camera !== prev.camera) sendCamera(); });
        // Follow mode: while someone is followed, my camera takes theirs on every update they send;
        // if they leave, I stop following.
        const unsubFollow = usePresence.subscribe((st) => {
          const id = useFacilitation.getState().following;
          if (!id) return;
          const p = st.peers[id];
          if (!p) { useFacilitation.getState().follow(null); return; }
          if (!p.hasView) return;
          const cur = useScene.getState().camera;
          const next = { x: canvas.clientWidth / 2 - p.viewX * p.viewZoom, y: canvas.clientHeight / 2 - p.viewY * p.viewZoom, zoom: p.viewZoom };
          if (Math.abs(next.x - cur.x) > 0.5 || Math.abs(next.y - cur.y) > 0.5 || next.zoom !== cur.zoom) useScene.getState().setCamera(next);
        });
        const detachTools = attachTools(ctx, () => TOOLS[toolRef.current] ?? selectTool);
        // Dragging an image onto the canvas (track 3, task 3). It sits next to the
        // tools and not inside the registry because it is not a tool: it has no button
        // in the toolbar and no mode -- the drop works whatever tool is
        // active. The point goes through the SAME screen -> world conversion as the
        // tools (ctx.toWorld); a DragEvent has clientX/clientY like a
        // PointerEvent, which is all that conversion reads.
        const detachDrop = attachImageDrop(canvas, (e) => ctx.toWorld(e as PointerEvent));
        cleanup = () => {
          detachTools();
          detachDrop();
          canvas.removeEventListener("pointermove", onMove);
          canvas.removeEventListener("pointerleave", onLeave);
          unsubView();
          unsubFac();
          unsubCam();
          unsubFollow();
          presence.stop();
          jobs.stop();
          presenceRef.current = null;
        };
      } catch (err) {
        console.error("bootstrap failed", err);
        // A failed bootstrap is a connection state like the others: it does not
        // recover on its own (no stream to resubscribe), so "error".
        // A document that does not exist (wrong link, deleted) instead has its
        // own card with the exit towards Home.
        if (!cancelled) {
          const ce = ConnectError.from(err);
          if (ce.code === Code.NotFound) setDocError({ notFound: true, message: ce.message });
          // A protected document opened without its link: not a lost connection, and reloading will not help.
          // An empty editor under a "reconnecting" banner said both.
          else if (ce.code === Code.Unauthenticated || ce.code === Code.PermissionDenied) setDocError({ notFound: false, denied: true, message: ce.message });
          else useScene.getState().setConnection("error", ce.message);
        }
      }
    })();

    return () => {
      cancelled = true;
      sync?.stop();
      cleanup();
    };
  }, []);

  // What a link may do is read on opening; the owner can change it while the page sits in a background tab
  // (remove protection, most of all). Coming back to the tab asks again, so "View only" does not outlive the truth.
  useEffect(() => {
    const again = () => {
      const docId = useScene.getState().scene?.id;
      if (!docId) return;
      try {
        void docClient.getAccess({ docId }).then((r) => useAccess.getState().setRole(r.role as Role), () => {});
      } catch { /* best effort, as on opening */ }
    };
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, []);

  // THE DRAWING LOOP, ON INVALIDATION. Scene and overlay are two separate
  // canvases (scene below, overlay above, see the "relative" container further
  // below) so the overlay -- selection bbox, handles, marquee -- can
  // redraw in screen space without ever touching the scene's pixels.
  //
  // It used to run at 60 fps ALWAYS, even with the editor idle: redrawing the whole
  // scene sixty times a second for nothing (battery, fan, and a large
  // document leaving no room for anything else). Now ONE frame is drawn
  // every time something visible has changed: the scene or the
  // camera/selection/previews (the store), other users (presence), an
  // image that arrived, a font that loaded, the canvas resized. Several
  // invalidations in the same frame make only one.
  //
  // The scene goes through SceneLayerCache: a heavy document, while only the
  // camera moves, reuses the last image instead of redrawing, and when
  // the movement ends (SETTLE_MS) it redoes the exact frame.
  useEffect(() => {
    // The real drawing is done by SceneSurface: it chooses between Canvas 2D (CPU) and CanvasKit
    // (GPU) and falls back to the CPU if the GPU fails. Without the WebGL canvas (tests
    // under jsdom) it always draws on the CPU.
    const surface = canvasRef.current && glRef.current
      ? new SceneSurface(canvasRef.current, glRef.current, imageCache, () => invalidate())
      : null;
    let raf = 0;
    let settle: ReturnType<typeof setTimeout> | null = null;
    let force = false;
    // Something the picture reads outside the stores (an image, a font, the clip) has arrived since the last frame.
    let arrived = true;
    // Changing page is a different picture, not a small change: the frame is redrawn in full (never a
    // reused snapshot), and the view goes where that page was left (or onto its content).
    const pageCameras = new PageCameras();
    // The camera the editor chose for a page, until the user moves it. The first one is chosen while the
    // bars around the canvas are still mounting: when the canvas then settles at its real size, the page
    // is framed again, or a book would open with its bottom edge off screen.
    // Once the document has been edited, only for what framesAgain allows.
    let framed: Camera | null = null;
    let framedScene: SceneState | null = null;
    let framedWidth = 0;
    // Framed with no page facing it.
    let framedAlone = false;
    const reframe = () => {
      const st = useScene.getState();
      const c = canvasRef.current;
      if (!untouched(framed, st.camera) || !st.scene || shownPage === null || !c) { framed = null; return; }
      const page = st.scene.pages.find((p) => p.id === shownPage);
      if (!framesAgain({ edited: st.scene !== framedScene, widthChanged: c.clientWidth !== framedWidth, sheet: !!(page?.width && page.height) })) return;
      const cam = new PageCameras().restore(st.scene, shownPage, c.clientWidth, c.clientHeight, st.camera, useSpreadView.getState().on ? facingPartner(st.scene, shownPage) : null);
      st.setCamera(cam);
      framed = cam;
      framedWidth = c.clientWidth;
      framedAlone = !facingPartner(st.scene, shownPage);
    };
    let shownPage = useScene.getState().currentPageId;
    const onPage = () => {
      const st = useScene.getState();
      if (st.currentPageId === shownPage) return;
      const prev = shownPage;
      if (shownPage !== null) pageCameras.save(shownPage, st.camera);
      shownPage = st.currentPageId;
      force = true;
      if (st.scene && shownPage !== null && canvasRef.current) {
        const c = canvasRef.current;
        // Within a spread the view stays where it is: the new page's origin is where the facing page was drawn.
        const sp = prev !== null && useSpreadView.getState().on ? facingPartner(st.scene, prev) : null;
        // Unless that spread was not there yet: a page added beside one framed alone fell outside the view.
        const joined = framedAlone && untouched(framed, st.camera);
        if (sp && sp.pageId === shownPage && !joined) st.setCamera({ ...st.camera, x: st.camera.x + sp.dx * st.camera.zoom });
        else {
          const cam = pageCameras.restore(st.scene, shownPage, c.clientWidth, c.clientHeight, st.camera, useSpreadView.getState().on ? facingPartner(st.scene, shownPage) : null);
          st.setCamera(cam);
          framed = cam;
          framedScene = st.scene;
          framedWidth = c.clientWidth;
          framedAlone = !facingPartner(st.scene, shownPage);
        }
      }
    };

    const frame = () => {
      raf = 0;
      // In Develop the canvas is covered by the code view: nothing to draw (and
      // no work). Going back to Design/Flows the view store invalidates.
      if (useFlowUi.getState().mode === "dev") return;
      const canvas = canvasRef.current;
      const overlay = overlayRef.current;
      // The posed scene when the timeline scrubs/plays/records, otherwise
      // the store's scene (same instance: no cost with the timeline idle).
      const scene = posedScene(true);
      // The page that faces the one on screen, drawn beside it (store/spread.ts).
      const spread = scene && useSpreadView.getState().on ? facingPartner(scene, useScene.getState().currentPageId) : null;
      // The page setup being tried, for the sheet and its lines alone.
      const sheets = scene ? withSheetPreview(scene, useScene.getState().currentPageId) : null;
      if (canvas && scene && sheets) {
        resizeCanvasToDisplaySize(canvas);
        if (paperRef.current) placeSheets(paperRef.current, sheetRects(sheets, useScene.getState().currentPageId, spread, useScene.getState().camera, canvas.clientWidth, canvas.clientHeight));
        const ctx = canvas.getContext("2d");
        if (ctx && surface) {
          const exact = surface.draw(withoutTyped(scene, useScene.getState().scene, useScene.getState().editingNodeId), useScene.getState().camera, useScene.getState().currentPageId, force, spread, arrived);
          force = false;
          arrived = false;
          if (settle) clearTimeout(settle);
          settle = exact
            ? null
            : setTimeout(() => {
                settle = null;
                force = true;
                invalidate();
              }, SETTLE_MS);
        }
      }
      if (overlay && scene && sheets) {
        resizeCanvasToDisplaySize(overlay);
        const octx = overlay.getContext("2d");
        // snapGuides: the alignment guides of the gesture in progress (T2).
        // penPreview: the path the pen tool is drawing. Neither is
        // document (the vector node does not exist until the path is finished),
        // so they go from the store to the overlay like the marquee -- and it is the ONLY
        // way the person drawing sees what they are doing.
        const { camera, selection, marquee, snapGuides, penPreview, linkPreview } = useScene.getState();
        if (octx) {
          // While the clip PLAYS the handles are not drawn: they would sit on
          // a geometry that changes every frame (and the animated scale is not in the
          // selection box). Paused or scrubbing they follow the posed geometry.
          const pageNow = sheets.pages.find((p) => p.id === useScene.getState().currentPageId) ?? sheets.pages[0];
          // Nor while a path's points or widths are edited: the box's handles sat on top of them and took no press.
          const st = useScene.getState();
          const onPoints = (st.nodeEdit !== null || st.widthEdit !== null) && selection.length === 1 && editable(scene.nodes.get(selection[0]!));
          // In what is drawn a piece of a combined shape is hidden, and not where it was: its frame is where the tools take hold of it.
          const posed = st.scene && arePieces(st.scene, selection) ? posedScene() : null;
          const measured = posed ? seenScene(posed) : scene;
          drawOverlay(octx, scene, camera, useTimeline.getState().playing || onPoints ? [] : selection, marquee, snapGuides, penPreview, linkPreview, pageNow ? { page: pageNow, settings: sheets.settings, left: isLeftPage(sheets, pageNow), guides: effectiveGuides(sheets, pageNow), partner: spread ? partnerSheet(sheets, spread) : undefined, bare: !useGuidesView.getState().on } : null, measured);
          const peers = usePresence.getState().peers;
          {
            const ne = useScene.getState().nodeEdit;
            if (ne) drawNodeEdit(octx, measured, camera, selection, ne.sel);
            const we = useScene.getState().widthEdit;
            if (we) drawWidthEdit(octx, measured, camera, selection, we.sel);
            const bp = useScene.getState().builderPreview;
            if (bp) drawBuilderPreview(octx, camera, bp);
            const found = useFoundText.getState();
            if (found.quads.length > 0 && found.pageId === pageNow?.id) drawFoundText(octx, camera, found.quads);
          }
          {
            const votes = tally(peers, useFacilitation.getState().votes);
            if (Object.keys(votes).length > 0) drawVotes(octx, scene, camera, votes, useFacilitation.getState().votes, useScene.getState().currentPageId ?? scene.pages[0]?.id ?? "");
          }
          // Comment pins (all modes): the threads of this page, plus the pin being placed.
          {
            const cu = useCommentsUi.getState();
            const pageId = useScene.getState().currentPageId ?? scene.pages[0]?.id ?? "";
            const pins = Object.keys(scene.comments).length > 0 ? pinsOf(scene, pageId, cu.showResolved) : [];
            if (pins.length > 0 || cu.draft) {
              drawCommentPins(octx, pins, camera, cu.activeId, cu.draft ? draftWorld(scene, cu.draft) : null);
            }
          }
          const layoutDrop = useScene.getState().layoutDrop;
          if (layoutDrop) drawLayoutDrop(octx, camera, layoutDrop);
          // The flows' arrows, above everything else of the document's overlay.
          const fu = useFlowUi.getState();
          if (fu.mode === "flows") {
            const flow = resolveFlow(scene, fu.currentFlowId);
            drawFlows(octx, scene, camera, {
              flowId: flow?.id ?? null,
              startId: flow?.startId ?? "",
              showAllFlows: fu.showAllFlows,
              selectedTransitionId: fu.selectedTransitionId,
              hoverTransitionId: fu.hoverTransitionId,
              connectPreview: fu.connectPreview,
              issueNodeIds: fu.issueNodeIds,
              issueTransitionIds: fu.issueTransitionIds,
            }, useScene.getState().currentPageId ?? null);
          }
          // People and agents last: a link's label over a pointer hid whose it was.
          if (Object.keys(peers).length > 0) {
            drawPeers(octx, scene, camera, peers, useScene.getState().currentPageId ?? null, workingOn(useIntents.getState().list));
          }
        }
      }
    };

    const again = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };
    const invalidate = () => {
      arrived = true;
      again();
    };

    const unsubs = [
      useScene.subscribe(onPage),
      // These change the marks above the drawing, and the drawing only through the scene and the camera it is given.
      useScene.subscribe(again),
      usePresence.subscribe(again),
      useIntents.subscribe(again),
      useFacilitation.subscribe(again),
      useFlowUi.subscribe(again),
      useCommentsUi.subscribe(again),
      useFoundText.subscribe(again),
      useSheetPreview.subscribe(again),
      useSpreadView.subscribe(invalidate),
      useGuidesView.subscribe(invalidate),
      // The playhead, the pose and the recording draft: the playback tick
      // is the only frame producer while animating, with the timeline idle nothing
      // arrives and the editor stays at zero frames.
      useTimeline.subscribe(invalidate),
      imageCache.subscribe(invalidate),
      // The same for an effect's file (a lookup table) and a sound a visualiser draws: the frame that asked for them had neither.
      onFxFileLoaded(invalidate),
      onAudioLoaded(invalidate),
      // Changing renderer (or its choice, which a GPU failure brings back to
      // CPU) must be redrawn right away.
      useRenderer.subscribe((st, prev) => {
        if (st.choice !== prev.choice) invalidate();
      }),
    ];
    // Resizing the canvas empties it: it must be redrawn. ResizeObserver is not
    // in every environment (jsdom): there the initial frame is enough.
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => { reframe(); invalidate(); }) : null;
    if (canvasRef.current) observer?.observe(canvasRef.current);
    // A font that arrives changes the text measures.
    const fonts = typeof document !== "undefined" ? document.fonts : undefined;
    fonts?.addEventListener?.("loadingdone", invalidate);
    window.addEventListener("resize", invalidate);
    invalidate();

    return () => {
      if (raf) cancelAnimationFrame(raf);
      if (settle) clearTimeout(settle);
      for (const u of unsubs) u();
      observer?.disconnect();
      surface?.dispose();
      fonts?.removeEventListener?.("loadingdone", invalidate);
      window.removeEventListener("resize", invalidate);
    };
  }, []);

  // LEAVING WITH CHANGES STILL ON THEIR WAY. A change is on screen at once and reaches the server after; a big
  // one (a long sheet, a manuscript) takes a while. Closing or reloading the tab meanwhile lost what had not
  // arrived, with no word: the browser now asks first, for as long as something is still to be sent.
  useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent) => {
      // What is being typed is saved when its field is left, and a page that goes away leaves no field: a chapter
      // written in one go was lost. Leaving it here sends it, and the question below gives it the time to arrive.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      if (useScene.getState().pending.length === 0) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, []);


  // Undo/redo shortcuts: on the window (not on the canvas) because the canvas is
  // not focusable -- same reason toolManager.ts listens to Escape/Delete
  // there. Ctrl (Windows/Linux) or Cmd (Mac, e.metaKey) + Z = undo, + Shift+Z (or
  // Ctrl+Y) = redo. Ignored inside a text field (isTextField) and ALWAYS
  // with preventDefault when handled, otherwise Ctrl+Z also does the browser's
  // native undo (e.g. on a contentEditable) in parallel to ours.
  //
  // Extra guard on useScene.getState().gesture (bug found in review): a
  // gesture (selectTool drag -- move/resize) stays open until the
  // pointerup arrives, regardless of the keyboard. If Ctrl/Cmd+Z
  // arrives mid-drag, store.ts::undo()/redo() are already the guard that
  // counts (they block by themselves, for any caller): this check here is
  // defense in depth, not the only barrier. preventDefault stays anyway
  // to avoid the browser's native undo.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // A radio or a checkbox is not a field one types in: undo and redo keep working after choosing an option.
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (isTypingField(e.target) && !((key === "z" || key === "y") && isUntouchedField(e.target))) return;
      // Ctrl/Cmd+F is Find and change: the browser's own find sees nothing of a canvas, and opened a bar that
      // found no word of the document.
      if (key === "f" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        useFindDialog.getState().setOpen(true);
        return;
      }
      const isRedo = (key === "z" && e.shiftKey) || key === "y";
      const isUndo = key === "z" && !e.shiftKey;
      if (!isRedo && !isUndo) return;
      e.preventDefault();
      if (useScene.getState().gesture) return; // gesture in progress: deferred, see store.ts
      if (isRedo) useScene.getState().redo();
      else useScene.getState().undo();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Mode shortcuts: F toggles Design / Flows, B opens the Board (and back), S opens Develop (and
  // S again goes back to Design), K activates "Connect" (entering Flows if needed). On the window, like the others, and
  // never inside a text field (isTextField) nor with a modifier pressed
  // (Ctrl+Alt+K belongs to the selection tool).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTextField(e.target) || isInDialog(e.target) || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (useFlowUi.getState().presenting) return;
      const key = e.key.toLowerCase();
      // F2 renames, as on a desktop. It did nothing, and the name typed next was taken for tools.
      if (key === "f2") {
        if (renameSelected()) e.preventDefault();
        return;
      }
      if (key === "f") {
        e.preventDefault();
        useFlowUi.getState().toggleMode();
      } else if (key === "s") {
        e.preventDefault();
        const fu = useFlowUi.getState();
        fu.setMode(fu.mode === "dev" ? "design" : "dev");
      } else if (key === "b") {
        e.preventDefault();
        const fu = useFlowUi.getState();
        fu.setMode(fu.mode === "board" ? "design" : "board");
      } else if (key === "k") {
        e.preventDefault();
        useFlowUi.getState().setMode("flows");
        chooseTool("connect");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // chooseTool writes a ref and a setState: stable enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A document of a vertical only has its modes (a book has no flows): if the one on screen is not
  // among them -- the document was just opened, or its vertical changed -- go to the vertical's first.
  const vertical = useScene((s) => verticalOf(s.scene));
  // THE PUBLISHING WORKSPACE: a page-layout shell -- tool rail on the left, a Control panel under the
  // document bar, a tabbed dock on the right and a status bar -- in place of the design editor's floating
  // tool dock and left panel. Same document, same canvas; only the chrome differs.
  const publishing = vertical === "publishing" && mode === "design";
  // Who is here, with the nickname and the link: in the document bar for Publishing, at the top of the right panel
  // (next to Share) in the design workspace.
  const presenceBar = <PresenceBar compact nickname={nickname} onNickname={(n) => { nicknameRef.current = n; setNickname(n); presenceRef.current?.setNickname(n); }} />;
  // The palette's entries are built in the language in force and rebuilt on a switch (ui/shell/paletteActions.ts).
  const { t, tx, lang } = useT();
  const docName = useScene((s) => s.scene?.name) || t("Untitled");
  const pageName = useScene((s) => s.scene?.pages.find((p) => p.id === s.currentPageId)?.name) || t("Page");
  const two = useScene((s) => s.selection.length === 2);
  const paletteActions = useMemo(
    () => buildPaletteActions({ tools: toolsForMode(mode, role), chooseTool, modes: verticalDef(vertical).modes, publishing, two, sheet }, translator(lang)),
    // chooseTool is recreated every render but only writes a ref and a setState: the list is stable enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mode, role, vertical, publishing, lang, two, sheet],
  );
  useEffect(() => {
    const wanted = modeFor(vertical, useFlowUi.getState().mode);
    if (wanted !== useFlowUi.getState().mode) useFlowUi.getState().setMode(wanted);
  }, [vertical, mode]);
  // A publication opens on its pages; another kind of document has no Pages tab to stay on.
  useEffect(() => {
    const { leftTab: tab, setLeftTab: set } = usePanels.getState();
    if (vertical === "publishing") { if (tab === "layers") set("pages"); } else if (tab === "pages") set("layers");
  }, [vertical]);

  // Leaving Flows brings the tool back to "Select" if it was "Connect"; entering
  // Flows does so if it was a drawing tool: nothing is drawn in flows.
  useEffect(() => {
    const ids = toolIdsOf(mode);
    if (!toolsForMode(mode, role).some((t) => t.id === toolRef.current)) { chooseTool("select"); return; }
    if (ids ? !ids.includes(toolRef.current) : toolRef.current === "connect" || BOARD_ONLY.includes(toolRef.current)) chooseTool("select");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, role]);

  // Copy / paste / duplicate (Ctrl/Cmd+C, +V, +D). On the window like the
  // shortcuts above and for the same reason (the canvas is not focusable);
  // the logic is all in tools/clipboard.ts, here there is only the mounting --
  // which however is the only point where the function becomes reachable.
  useEffect(() => attachClipboardShortcuts(), []);

  // M opens/closes the timeline (ui/timeline/shortcuts.ts).
  useEffect(() => attachTimelineShortcuts(), []);

  // Images that failed to load are retried when the network comes back or
  // when the tab returns to the foreground (track 3, task 3). Without it, a
  // momentary outage would leave that node as a placeholder for the whole
  // life of the page, with the file still there on disk.
  useEffect(() => attachImageRecovery(), []);

  // Words written while the connection was down, or in a tab that crashed, come back (store/textDraft.ts).
  useEffect(() => attachTextDrafts(), []);

  // The pill said "connected" even with a dead stream: the bootstrap had succeeded
  // and nobody looked at that state again. Now it is SyncClient that
  // keeps `connection` up to date for the whole life of the stream, reconnections
  // included, and the pill just reads it.
  const statusLabel =
    connection === "connected"
      ? t("connected")
      : connection === "reconnecting"
        ? t("reconnecting…")
        : connection === "error"
          ? t("disconnected")
          : t("connecting…");

  // Its row pushes the editor down: not in the middle of a drag.
  const bannerFor = useHeldWhilePressed(connection);
  const leftOpen = usePanels((s) => s.left);
  const rightOpen = usePanels((s) => s.right);

  if (docError) return <DocUnavailable notFound={docError.notFound} denied={docError.denied} revoked={docError.revoked} message={docError.message} />;

  return (
    // A drag that began on a title or a label painted the words of the panels blue, as in a page: here one drags objects.
    // What is there to be read and copied stays selectable: fields and code (index.css), comments, the Develop mode.
    <div className={`flex h-screen flex-col gap-px bg-line text-fg ${mode === "dev" ? "" : "select-none"}`}>
      <ContextMenuHost />
      {/* Two different notices because the two situations ask for different things: while
          reconnecting the user can wait (what was already sent stays queued and the backlog will confirm
          it), with attempts exhausted they cannot. The first says to WAIT: a change made while the server
          is away is refused and rolled back (rpc/syncClient.ts, failure policy), so promising that it
          "stays queued" cost people the work they did while reading it. */}
      {bannerFor === "reconnecting" && (
        <Banner tone="warn">
          {/* Someone who only looks has no changes to lose: they are told what it means for them. */}
          {!canComment(role) ? t("Connection to the server lost. Reconnecting: what you see may be out of date until it comes back.") : t("Connection to the server lost ({error}). Reconnecting: what you already changed will be confirmed on return, but a change made now may be lost. Wait for the connection to come back.", { error: syncError ?? "" })}
        </Banner>
      )}
      {bannerFor === "error" && (
        <Banner tone="warn">
          {!canComment(role) ? t("Connection to the server lost and not coming back by itself. Reload the page to see the document as it is now.") : t("Connection to the server lost ({error}). Reconnection attempts are over: changes are no longer confirmed, reload the page to resume.", { error: syncError ?? "" })}
        </Banner>
      )}
      {/* The document bar: a full-width island above the columns. */}
      {/* Landmarks (header, main) let a screen reader jump between the bar, the panels and the drawing;
          `contents`, so they take no part in the layout. */}
      <header className="contents">
        <TopBar presence={vertical === "publishing" ? presenceBar : null} onNewDocument={() => navigate(HOME_TEMPLATES_PATH)} connection={connection} statusLabel={statusLabel} />
        {publishing && <ControlBar />}
      </header>
      {/* THE THREE COLUMNS: left panel, canvas in the middle, properties on the right.
          `min-h-0` on the row and `min-w-0` on the central column are not
          decorations: without them, a flex child NEVER shrinks below its own
          natural size, and a long list is enough for the row to burst
          the window's height pushing the canvas off screen.
          The panels are SIBLINGS of the canvas, they do not sit on top of it: they do not steal
          events and the width they occupy is taken away from the layout (the canvas
          resizes on its own: resizeCanvasToDisplaySize reads clientWidth on
          every frame and eventToCanvasPoint starts from getBoundingClientRect).
          Each column is an island (ISLAND_CLS) set apart from the others by the gap. */}
      <div className="relative flex min-h-0 flex-1 gap-px">
        {/* A notice that comes and goes lies over the drawing. As a row at the top it pushed the whole editor down
            when it came, and what was being dragged at that moment landed away from the pointer. */}
        {(lastError || notice) && (
          <div className="pointer-events-none absolute inset-x-3 top-2 z-40 flex flex-col items-center gap-2">
            {lastError && (
              <div className={NOTICE_CLS}>
                <Banner tone="danger" onClose={clearError}>
                  {/* The network's failure is said in a person's words; the server's own refusal keeps its reason. */}
                  {isNetworkFailure(lastError)
                    ? t("No connection: the change was not saved and has been undone. Try again once you are back online.")
                    : t("Change not saved and rolled back: {error}", { error: lastError })}
                </Banner>
              </div>
            )}
            {notice && <div className={NOTICE_CLS}><Banner tone="info" onClose={clearNotice}>{tx(notice)}</Banner></div>}
          </div>
        )}
        {publishing && <ToolDock variant="rail" tools={toolsForMode(mode, role)} toolId={toolId} onChoose={chooseTool} mode={mode} />}
        {publishing ? null : mode === "dev" ? (
          <aside aria-label={t("Readiness")} className={`${leftOpen ? "flex" : "hidden"} w-72 shrink-0 flex-col overflow-hidden ${ISLAND_CLS}`}>
            <ReadinessPanel />
          </aside>
        ) : mode === "flows" ? (
          <aside aria-label={t("Flows")} className={`${leftOpen ? "flex" : "hidden"} w-72 shrink-0 flex-col overflow-hidden ${ISLAND_CLS}`}>
            <FlowPanel />
          </aside>
        ) : (
          <aside aria-label={t("Layers and components")} className={`${leftOpen ? "flex" : "hidden"} w-72 shrink-0 overflow-hidden ${ISLAND_CLS}`}>
            {/* THE FIGMA-STYLE LEFT SIDE: an icon rail (File, Assets, Comments, Variables) and, beside it, the
                panel of the one chosen -- Pages above Layers under File. The rail is the tab list, so the tabs
                keep their names ("Layers", "Components", "Comments"). */}
            <Tabs orientation="vertical" className="flex min-h-0 min-w-0 flex-1" selectedKey={leftTab} onSelectionChange={(k) => setLeftTab(k as LeftTab)}>
              <div className="flex w-12 shrink-0 flex-col items-center gap-1 border-r border-line py-2">
              <TabList aria-label={t("Panel")} className="flex flex-col items-center gap-1">
                {([["layers", "Layers", "layers"], ["components", "Components", "components"], ["comments", "Comments", "comment"]] as const).map(([id, label, icon]) => (
                  <Tab
                    key={id}
                    id={id}
                    aria-label={t(label)}
                    className={({ isSelected }) =>
                      `flex h-9 w-9 cursor-default items-center justify-center rounded-md outline-none focus-visible:shadow-[var(--ring)] ` +
                      (isSelected ? "bg-accent-soft text-accent" : "text-fg-subtle hover:bg-surface-3 hover:text-fg")
                    }
                  >
                    <Icon name={icon} size={16} />
                  </Tab>
                ))}
              </TabList>
                {/* Variables are edited in their dialog: like its entry in the document menu, only for someone who can edit. */}
                {canWrite(role) && <button
                  type="button"
                  aria-label={t("Variables")}
                  title={t("Variables")}
                  onClick={() => useVariablesDialog.getState().setOpen(true)}
                  className="flex h-9 w-9 items-center justify-center rounded-md text-fg-subtle outline-none hover:bg-surface-3 hover:text-fg focus-visible:shadow-[var(--ring)]"
                >
                  <Icon name="variables" size={16} />
                </button>}
              </div>
              <div className="flex min-w-0 flex-1 flex-col">
                <TabPanel id="layers" className="flex min-h-0 flex-1 flex-col outline-none">
                  <PagesList />
                  <div className="min-h-0 flex-1 overflow-hidden"><LayersPanel /></div>
                </TabPanel>
                <TabPanel id="components" className="relative min-h-0 flex-1 overflow-y-auto outline-none">
                  <ComponentsPanel />
                </TabPanel>
                <TabPanel id="comments" className="min-h-0 flex-1 overflow-hidden outline-none">
                  <CommentsPanel />
                </TabPanel>
              </div>
            </Tabs>
          </aside>
        )}
        {/* The central column: the canvas and, below, the timeline (only in Design, opened
            with M or from the dock). The timeline is a SIBLING of the canvas like the side
            panels: the canvas resizes on its own (resize -> invalidation). */}
        <main className="relative flex min-h-0 min-w-0 flex-1 flex-col gap-px">
        <h1 className="sr-only">{docName}</h1>
        <div className="@container relative min-h-0 min-w-0 flex-1 overflow-hidden bg-canvas">
          {/* The cursor comes from the active tool; during a temporary pan (space
              or middle button) the tool manager overrides it on the DOM. */}
          {/* The white sheets of a page with a size (renderer/paper), under every canvas: the draw loop places them. */}
          <div ref={paperRef} aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
            <div data-sheet="page" className="absolute hidden bg-white" />
            <div data-sheet="facing" className="absolute hidden bg-white" />
          </div>
          {/* The GPU's WebGL canvas: below, without events, hidden until the
              GPU is chosen and ready. */}
          <canvas
            id="scene-gl"
            ref={glRef}
            style={{ display: "none" }}
            className="pointer-events-none absolute inset-0 block h-full w-full"
          />
          <canvas
            id="scene"
            ref={canvasRef}
            role="img"
            aria-label={pageName}
            style={{ cursor: (TOOLS[toolId] ?? selectTool).cursor }}
            className="absolute inset-0 block h-full w-full touch-none"
            // A press on the facing page of a spread makes it the page on screen (its coordinates become
            // the working ones, the view does not move), and then goes on to the tool as usual.
            onPointerDownCapture={(e) => {
              const st = useScene.getState();
              if (!st.scene || e.button !== 0 || !useSpreadView.getState().on) return;
              const sp = facingPartner(st.scene, st.currentPageId);
              if (!sp) return;
              const p = eventToCanvasPoint(e.currentTarget, e);
              const world = screenToWorld(st.camera, p.x, p.y);
              if (pointOnFacingPage(st.scene, st.currentPageId, sp, world)) st.setCurrentPage(sp.pageId);
            }}
            // Right click: the menu of the node under the pointer (it becomes the selection unless it
            // already is part of it). Design mode, with write access, like every edit.
            onContextMenu={(e) => {
              e.preventDefault();
              const st = useScene.getState();
              if (!st.scene || mode !== "design" || !canWrite(role)) return;
              const p = eventToCanvasPoint(e.currentTarget, e);
              const world = screenToWorld(st.camera, p.x, p.y);
              const pick = pickTarget(st.scene, world, false, st.selection, st.camera.zoom, st.currentPageId);
              // An empty spot: the selection is let go, and the menu offers Paste and Select all.
              if (pick.mode === "marquee") st.setSelection([]);
              openContextMenu(e.clientX, e.clientY, pick.mode === "single" ? pick.id : undefined);
            }}
          />
          {/* overlay: selection bbox + handles + marquee, in screen space.
              pointer-events-none: all listeners stay on the "scene" canvas,
              the overlay is purely visual and must not steal events. */}
          <canvas id="overlay" ref={overlayRef} className="pointer-events-none absolute inset-0 block h-full w-full" />
          {/* Onboarding: "Where do you start?" on an empty document, then the first steps. It does not
              capture the canvas's events outside the card (home/CanvasOnboarding.tsx). */}
          {/* Out of sight in Develop, where the code covers it: Tab still stopped on its buttons, which nobody could
              see. Hidden and not unmounted, because it measures the canvas to frame the document on opening. */}
          <div className={mode === "dev" ? "invisible" : undefined}>
            <CanvasOnboarding onDrawScreen={() => { chooseTool("select"); addScreen(); }} onNote={mode === "board" ? () => chooseTool("sticky") : undefined} onConnect={() => { useFlowUi.getState().setMode("flows"); chooseTool("connect"); }} connecting={toolId === "connect"} drawing={toolId !== "select" && toolId !== "hand"} />
          </div>
          {/* The text editing field: INSIDE this container because it is
              positioned `absolute` on the node's screen coordinates, and above
              the two canvases because it must cover them. `key`: one session per node,
              so going from one text to another remounts the field instead of
              reusing it. */}
          {editingNodeId && <TextEditorOverlay key={editingNodeId} nodeId={editingNodeId} />}
          {/* Develop: the code view covers the canvas (which stays mounted: the tools and the
              drawing loop use it) and sits BELOW the dock (z-20). */}
          {mode === "dev" && <CodeWorkbench />}
          {mode === "board" && <FacilitationBar myId={CLIENT_ID} />}
          {/* In Develop the code covers the canvas: there is nothing to point at or pan, and a dock floating over the code hides its last lines. */}
          {!publishing && mode !== "dev" && <ToolDock tools={toolsForMode(mode, role)} toolId={toolId} onChoose={chooseTool} mode={mode} />}
        </div>
        {mode === "design" && !publishing && <TimelinePanel />}
        </main>
        {/* Six tabs in one row: at 320 px the last one, Comments, fell off the window in German and Portuguese.
            It gives way on a phone, where beside the tools it was wider than the screen and the whole page slid. */}
        {publishing ? (
          <aside aria-label={t("Dock")} className={`${rightOpen ? "flex" : "hidden"} w-[356px] min-w-64 flex-col overflow-hidden ${ISLAND_CLS}`}>
            <Tabs className="flex min-h-0 flex-1 flex-col" selectedKey={dockTab} onSelectionChange={(k) => setDockTab(String(k) as DockTab)}>
              <TabList aria-label={t("Dock")} className="flex shrink-0 justify-between overflow-x-auto border-b border-line px-1 pt-1 [scrollbar-width:none]">
                {([["properties", "Properties"], ["pages", "Pages"], ["layers", "Layers"], ["styles", "Styles"], ["preflight", "Preflight"], ["comments", "Comments"]] as const).map(([id, label]) => (
                  <Tab
                    key={id}
                    id={id}
                    aria-label={t(label)}
                    className={({ isSelected }) =>
                      `flex h-9 cursor-default items-center border-b-2 px-1 text-[12px] leading-tight max-sm:px-0.5 max-sm:text-[11px] font-medium outline-none focus-visible:shadow-[var(--ring)] ` +
                      (isSelected ? "border-accent text-fg" : "border-transparent text-fg-subtle hover:text-fg")
                    }
                  >
                    {id === "comments" ? <Icon name="comment" size={14} /> : t(label)}
                  </Tab>
                ))}
              </TabList>
              <TabPanel id="properties" className="relative min-h-0 flex-1 overflow-y-auto outline-none"><PropertiesPanel /></TabPanel>
              <TabPanel id="pages" className="min-h-0 flex-1 overflow-hidden outline-none"><PagesPanel /></TabPanel>
              <TabPanel id="layers" className="min-h-0 flex-1 overflow-hidden outline-none"><LayersPanel /></TabPanel>
              <TabPanel id="styles" className="min-h-0 flex-1 overflow-hidden outline-none"><StylesPanel /></TabPanel>
              <TabPanel id="preflight" className="min-h-0 flex-1 overflow-hidden outline-none"><PreflightPanel /></TabPanel>
              <TabPanel id="comments" className="min-h-0 flex-1 overflow-hidden outline-none"><CommentsPanel /></TabPanel>
            </Tabs>
          </aside>
        ) : (
        <aside aria-label={mode === "dev" ? t("Ship") : t("Properties")} className={`${rightOpen ? "flex" : "hidden"} w-72 shrink-0 flex-col overflow-hidden ${ISLAND_CLS}`}>
          <ShareHeader presence={presenceBar} />
          {/* The mode tabs, at the top of the right panel as in a design tool. */}
          <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-1.5">
            <ModeTabs />
          </div>
          <div className="min-h-0 flex-1 overflow-hidden">
          {mode === "dev" ? (
            <ShipPanel />
          ) : mode === "flows" ? (
            // The selected arrow's properties; else the screen's metadata at the top, the usual properties below.
            // On a short window the two scroll together: the metadata alone filled it, and no property could be reached.
            <TransitionProperties>
              <div className="flex h-full flex-col [@media(max-height:560px)]:block [@media(max-height:560px)]:overflow-y-auto">
                <ScreenMetaEditor />
                <div className="relative min-h-0 flex-1 overflow-y-auto [@media(max-height:560px)]:overflow-visible">
                  <PropertiesPanel />
                </div>
              </div>
            </TransitionProperties>
          ) : toolId === "frame" && !sheet ? (
            <ScreenSizes onDone={() => chooseTool("select")} />
          ) : (
            <PropertiesPanel />
          )}
          </div>
        </aside>
        )}
      </div>
      {publishing && <StatusBar />}
      <ActionsPalette actions={paletteActions} />
      {presenting && <PrototypePlayer onClose={() => useFlowUi.getState().setPresenting(false)} />}
    </div>
  );
}
