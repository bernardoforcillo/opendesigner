import { Suspense, lazy, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import {
  Outlet,
  RouterProvider,
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  useLocation,
  notFound,
  redirect,
  type RouterHistory,
} from "@tanstack/react-router";
import { NuqsAdapter } from "nuqs/adapters/tanstack-router";
import { parseAsBoolean, parseAsString, parseAsStringLiteral, useQueryState } from "nuqs";
import { useScene } from "@/store/store";
import { useFlowUi } from "@/store/flowUi";
import { useRenderer } from "@/store/rendererChoice";
import { Home } from "@/home/Home";
import { DocIdContext } from "@/home/DocIdContext";
import { legacyRedirect, normalizeDocId } from "@/home/route";
import { documentTitleFor } from "@/home/title";
import { useT } from "@/i18n";
import { Logo } from "@/shared/components/atoms/Logo";
import { PageNotFound } from "@features/home/components/atoms/PageNotFound";
import { AppCrashed } from "@features/home/components/atoms/AppCrashed";

// The editor is most of the bundle and Home needs none of it: it loads when a document opens.
const App = lazy(() => import("@/ui/App").then((m) => ({ default: m.App })));

// THE APP ROUTER (TanStack Router, path history) + the query-string state
// (nuqs). The routes are described in route.ts; the shared links are
// `/doc/<id>`. The server answers index.html for those paths (internal/server/webui.go).

export const RENDERERS = ["cpu", "gpu"] as const;

type HomeSearch = { templates?: true };
type DocSearch = { renderer?: (typeof RENDERERS)[number]; page?: string };

export interface RouterSlots {
  /** The editor (tests pass a stand-in). */
  editor?: ReactNode;
  /** The Home (tests pass a stand-in). */
  home?: ReactNode;
}

export function createAppRouter({ editor, home, history }: RouterSlots & { history?: RouterHistory } = {}) {
  const rootRoute = createRootRoute({
    // Links from before the router: `#doc=<id>` and `#new`.
    beforeLoad: ({ location }) => {
      const r = legacyRedirect(location.hash);
      if (r?.to === "/doc/$docId") throw redirect({ to: r.to, params: r.params, replace: true });
      if (r?.to === "/") throw redirect({ to: r.to, search: r.search, replace: true });
    },
    component: () => (
      <NuqsAdapter>
        <TitleSync />
        <Outlet />
      </NuqsAdapter>
    ),
  });

  const homeRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    validateSearch: (s: Record<string, unknown>): HomeSearch => (s.templates === true || s.templates === "true" ? { templates: true } : {}),
    component: function HomeRoute() {
      const [templates] = useQueryState("templates", parseAsBoolean.withDefault(false));
      return <>{home ?? <Home focusTemplates={templates} />}</>;
    },
  });

  const docRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/doc/$docId",
    validateSearch: (s: Record<string, unknown>): DocSearch => ({
      ...(s.renderer === "cpu" || s.renderer === "gpu" ? { renderer: s.renderer } : {}),
      ...(typeof s.page === "string" && s.page !== "" ? { page: s.page } : {}),
    }),
    // An id that is not a well-formed one is not an editor. It is most often a link cut short in a chat or a
    // mail: the person is told the address leads nowhere, not dropped on the Home wondering where the document is.
    beforeLoad: ({ params }) => {
      if (!normalizeDocId(params.docId)) throw notFound();
    },
    component: function DocRoute() {
      const { docId } = docRoute.useParams();
      // `key` = the id: switching from one document to another (a pasted link, the
      // Back button) remounts the editor from scratch, with a new SyncClient.
      return (
        <DocIdContext.Provider value={docId.toLowerCase()}>
          <EditorHost key={docId}>{editor ?? <Suspense fallback={<EditorLoading />}><App /></Suspense>}</EditorHost>
        </DocIdContext.Provider>
      );
    },
  });

  return createRouter({
    routeTree: rootRoute.addChildren([homeRoute, docRoute]),
    history: history ?? createBrowserHistory(),
    // The only dynamic content is the editor itself; no data loading.
    defaultPreload: false,
    // An address outside the two routes: a card with a way back, not the router's bare "Not Found".
    defaultNotFoundComponent: PageNotFound,
    // A screen that throws while drawing: say the work is safe and offer a reload, not a stack trace.
    defaultErrorComponent: ({ error }) => <AppCrashed error={error} />,
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}

export function AppRouter({ router }: { router: ReturnType<typeof createAppRouter> }) {
  return <RouterProvider router={router} />;
}

/** The browser tab title: the document's name in the editor, the app's in Home. */
function TitleSync() {
  const inEditor = useLocation({ select: (l) => l.pathname.startsWith("/doc/") });
  const name = useScene((s) => s.scene?.name ?? "");
  const title = documentTitleFor(inEditor && name.trim() !== "" ? name : null);
  useEffect(() => {
    document.title = title;
  }, [title]);
  return null;
}

// What stands in while the editor's script is on its way: the mark and a word, so a slow
// connection shows something other than a blank page.
function EditorLoading() {
  const { t } = useT();
  return (
    <div role="status" className="flex h-full min-h-screen flex-col items-center justify-center gap-3 bg-canvas text-[13px] text-fg-muted">
      <Logo />
      {t("Loading…")}
    </div>
  );
}

// The editor shell. The editor shares the stores (scene, flows view)
// with the rest of the app, which are global: on exit they must be brought back to the
// initial state, otherwise the next document would open showing for an
// instant the previous one's drawing, in its mode and with its prototype
// open.
function EditorHost({ children }: { children: ReactNode }) {
  useLayoutEffect(() => {
    const reset = () => {
      useScene.getState().setScene(null);
      const ui = useFlowUi.getState();
      ui.setPresenting(false);
      ui.setMode("design");
      ui.setCurrentFlow(null);
    };
    reset();
    return reset;
  }, []);
  return (
    <>
      <RendererQuerySync />
      <PageQuerySync />
      {children}
    </>
  );
}

// `?renderer=cpu|gpu` <-> the renderer choice. The URL wins on load (the store
// is already initialised from it) and follows later changes of the choice, so
// the link in the address bar reproduces what you see.
function RendererQuerySync() {
  const [param, setParam] = useQueryState("renderer", parseAsStringLiteral(RENDERERS));
  const choice = useRenderer((s) => s.choice);
  const setChoice = useRenderer((s) => s.setChoice);
  useLayoutEffect(() => {
    if (param && param !== useRenderer.getState().choice) setChoice(param);
  }, [param, setChoice]);
  // Only CHANGES of the choice are written to the URL (not the initial value, which
  // came from it or from the saved preference): otherwise the two effects
  // would chase each other on the first render.
  const previous = useRef(choice);
  useLayoutEffect(() => {
    if (previous.current === choice) return;
    previous.current = choice;
    // Keep the address bar clean until the choice leaves the default.
    const wanted = choice === "gpu" ? "gpu" : param === null ? null : "cpu";
    if (wanted !== param) void setParam(wanted, { history: "replace" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [choice]);
  return null;
}

// `?page=<pageId>` <-> the page on screen. A link with it opens that page; changing page writes it
// (a history entry, so Back returns to the previous page). The FIRST page is the default and
// leaves the address bar clean; an id that is not a page of the document is dropped.
export function PageQuerySync() {
  const [param, setParam] = useQueryState("page", parseAsString);
  const pages = useScene((s) => s.scene?.pages);
  const current = useScene((s) => s.currentPageId);
  const setCurrentPage = useScene((s) => s.setCurrentPage);
  const first = pages?.[0]?.id ?? null;
  const ready = pages !== undefined;

  // The URL wins when it names a page of this document.
  useLayoutEffect(() => {
    if (!ready || param === null) return;
    if (pages!.some((p) => p.id === param)) {
      if (param !== useScene.getState().currentPageId) setCurrentPage(param);
    } else {
      void setParam(null, { history: "replace" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [param, ready]);

  // Later changes of page follow into the URL.
  const previous = useRef(current);
  useLayoutEffect(() => {
    if (previous.current === current) return;
    previous.current = current;
    if (current === null) return;
    const wanted = current === first ? null : current;
    if (wanted !== param) void setParam(wanted, { history: "push" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);
  return null;
}
