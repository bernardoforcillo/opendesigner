import { useTimeline } from "@/animation/timelineStore";
import "@testing-library/jest-dom/vitest";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import { Dialog, Modal, ModalOverlay } from "react-aria-components";
import { ActionsPalette, offeredIn, offeredTo } from "@/ui/shell/ActionsPalette";
import { useAccess } from "@/rpc/access";
import { buildPaletteActions } from "@/ui/shell/paletteActions";
import { restingActions, piecesOf, rankActions, useActionsPalette, type PaletteAction } from "@/store/actions";
import { useScene } from "@/store/store";
import { useFlowUi } from "@/store/flowUi";
import { emptyScene, type NodeLite } from "@/store/types";
import type { Op } from "@/gen/opendesigner/v1/opendesigner_pb";
import { translator, useLanguage } from "@/i18n";

const act1 = (id: string, label: string, group = "Tools", run: () => void = () => {}): PaletteAction => ({ id, label, group, run });

describe("rankActions", () => {
  const list = [act1("a", "Zoom to fit", "View"), act1("b", "Fit text", "Tools"), act1("c", "Rectangle", "Tools"), act1("d", "Zoom in", "View"), act1("e", "Undo", "Edit")];

  it("does not mind missing or extra accents, and keeps kana apart", () => {
    const l = [{ ...act1("dl", "Télécharger"), also: "círculo, öffnen" }, act1("hou", "ボード"), act1("other", "Fit")];
    for (const q of ["telecharger", "TÉLÉ", "circulo", "offnen", "öffnen"]) expect(rankActions(l, q).map((a) => a.id), q).toEqual(["dl"]);
    expect(rankActions(l, "fít").map((a) => a.id)).toEqual(["other"]);
    expect(rankActions(l, "ボ").map((a) => a.id)).toEqual(["hou"]);
    expect(rankActions(l, "ホ")).toEqual([]);
  });

  it("lists everything in order for an empty query, capped", () => {
    expect(rankActions(list, "").map((a) => a.id)).toEqual(["a", "b", "c", "d", "e"]);
    expect(rankActions(list, " ", 2).map((a) => a.id)).toEqual(["a", "b"]);
  });

  it("ranks a prefix before a word start before a substring before a group, shortest first", () => {
    expect(rankActions(list, "fit").map((a) => a.id)).toEqual(["b", "a"]); // "Fit text" starts with it; "Zoom to fit" has the word
    expect(rankActions(list, "ect").map((a) => a.id)).toEqual(["c"]); // substring
    expect(rankActions(list, "view").map((a) => a.id)).toEqual(["d", "a"]); // by group, the shorter label first
    expect(rankActions(list, "zzz")).toEqual([]);
  });

  it("finds a command by several of its words typed loosely, in any order, below every closer match", () => {
    const tools = [act1("o", "Tools for objects (repeat, gap)…", "Document"), act1("p", "Export PDF for print…", "Export"), act1("t", "Text tool", "Tools")];
    expect(rankActions(tools, "object tools").map((a) => a.id)).toEqual(["o"]);
    expect(rankActions(tools, "print pdf").map((a) => a.id)).toEqual(["p"]);
    expect(rankActions(tools, "tool text").map((a) => a.id)).toEqual(["t"]);
    // Singular for plural, as people type it.
    expect(rankActions([act1("i", "Strumenti per oggetti (ripeti)…", "Documento")], "strumenti oggetto").map((x) => x.id)).toEqual(["i"]);
    // One word that fits nothing sinks the match: the query then goes to the agent, as before.
    expect(rankActions(tools, "object zebra")).toEqual([]);
    // A phrase that matches as written still ranks first.
    expect(rankActions(tools, "text tool")[0].id).toBe("t");
  });
});

describe("buildPaletteActions", () => {
  const base = { tools: [{ id: "select" as const, label: "Select" }, { id: "text" as const, label: "Text" }], chooseTool: () => {}, modes: ["design" as const, "flows" as const] };

  it("prefers the person's own word to the beginning of an English one, and a whole word to a longer one", () => {
    const first = (lang: "pt-BR" | "fr" | "it", q: string) => rankActions(buildPaletteActions({ ...base, publishing: false }, translator(lang)), q)[0]?.id;
    expect(first("pt-BR", "cor")).toBe("prop:fill"); // not "Corner radius"
    expect(first("fr", "masque")).toBe("edit:mask"); // not "Masquer", which hides
    expect(first("it", "corner")).toBe("prop:radius"); // the English name still finds it
    expect(first("it", "duplicate")).toBe("edit:duplicate");
  });

  it("offers to join two objects only while two are selected", () => {
    const first = (two: boolean) => rankActions(buildPaletteActions({ ...base, publishing: false, two }, translator("en")), "connect")[0]?.id;
    expect(first(true)).toBe("edit:connect");
    expect(first(false)).toBe("mode:flows");
  });

  it("cuts a question in Japanese or Chinese into its words", () => {
    expect(piecesOf("PNG書き出し")).toEqual(["PNG", "書き出し"]);
    expect(piecesOf("コードをダウンロード")).toEqual(["コード", "ダウンロード"]);
    expect(piecesOf("查找和替换")).toEqual(["查找", "替换"]);
    const first = (lang: "ja" | "zh-Hans", q: string) => rankActions(buildPaletteActions({ ...base, publishing: false }, translator(lang)), q)[0]?.id;
    expect(first("ja", "PNG書き出し")).toBe("export-page:png");
    expect(first("zh-Hans", "导出PNG")).toBe("export-page:png");
    expect(first("ja", "取り消し")).toBe("edit:undo"); // not "取り消し線", the strikethrough
    expect(first("zh-Hans", "猫")).toBeUndefined();
  });

  it("leads to a property by the words people use for it", () => {
    const it = buildPaletteActions({ ...base, publishing: false }, translator("it"));
    const first = (q: string) => rankActions(it, q)[0]?.id;
    expect(first("opacità")).toBe("prop:opacity");
    expect(first("arrotonda gli angoli")).toBe("prop:radius");
    expect(first("colore di sfondo")).toBe("prop:fill");
    expect(first("testo giustificato")).toBe("prop:text-align");
    expect(first("linea del tempo")).toBe("view:animation");
    const book = buildPaletteActions({ ...base, publishing: true }, translator("it"));
    expect(book.some((a) => a.id === "prop:grid")).toBe(false);
  });

  it("opens the animation of a design, and gives no two commands the same key", () => {
    const all = buildPaletteActions({ ...base, tools: [...base.tools, { id: "builder", label: "Shape builder" }], publishing: false });
    const animation = all.find((a) => a.id === "view:animation")!;
    expect(animation.also).toContain("timeline");
    const before = useTimeline.getState().open;
    animation.run();
    expect(useTimeline.getState().open).toBe(!before);
    useTimeline.getState().setOpen(before);
    // M opened the animation and picked the shape builder at once.
    const keys = all.flatMap((a) => (a.keys ? [a.keys] : []));
    expect(keys.filter((k, n) => keys.indexOf(k) !== n)).toEqual([]);
    expect(buildPaletteActions({ ...base, publishing: true }).some((a) => a.id === "view:animation")).toBe(false);
  });

  it("offers the tools of the mode, the modes of the vertical, zoom and history", () => {
    const ids = buildPaletteActions({ ...base, publishing: false }).map((a) => a.id);
    expect(ids).toEqual(expect.arrayContaining(["tool:select", "tool:text", "mode:design", "mode:flows", "zoom:fit", "zoom:selection", "edit:undo", "edit:redo"]));
    expect(ids).not.toContain("view:spread");
  });

  it("adds spreads and the dock tabs in the Publishing workspace", () => {
    const ids = buildPaletteActions({ ...base, publishing: true }).map((a) => a.id);
    expect(ids).toEqual(expect.arrayContaining(["view:spread", "dock:styles", "dock:preflight"]));
    const book = buildPaletteActions({ ...base, publishing: true });
    for (const q of ["master", "masters"]) expect(rankActions(book, q)[0]?.id).toBe("dock:pages");
  });

  it("runs the tool it names", () => {
    const chooseTool = vi.fn();
    buildPaletteActions({ ...base, chooseTool, publishing: false }).find((a) => a.id === "tool:text")!.run();
    expect(chooseTool).toHaveBeenCalledWith("text");
  });

  it("finds a mode by what people go there for, and the clipboard by name", () => {
    const actions = buildPaletteActions({ ...base, modes: ["design", "flows", "dev"], publishing: false });
    for (const q of ["code", "zip", "download", "react"]) expect(rankActions(actions, q)[0]?.id).toBe("mode:dev");
    for (const q of ["connect", "link"]) expect(rankActions(actions, q)[0]?.id).toBe("mode:flows");
    const inItalian = buildPaletteActions({ ...base, modes: ["design", "flows", "dev"], publishing: false }, translator("it"));
    for (const q of ["codice", "scarica", "code", "zip"]) expect(rankActions(inItalian, q)[0]?.id).toBe("mode:dev");
    for (const q of ["collega", "connect"]) expect(rankActions(inItalian, q)[0]?.id).toBe("mode:flows");
    expect(rankActions(actions, "copy")[0]?.id).toBe("edit:copy");
    expect(rankActions(actions, "cut")[0]?.id).toBe("edit:cut");
    expect(rankActions(actions, "paste")[0]?.id).toBe("edit:paste");
  });

  it("leaves the verb out in the languages that write no spaces", () => {
    const ja = [act1("img", "画像を配置…"), act1("doc:home", "ホーム")];
    const verbs = "追加, 挿入, 表示, を, add";
    expect(rankActions(ja, "画像を挿入")).toEqual([]);
    expect(rankActions(ja, "画像を挿入", undefined, verbs).map((x) => x.id)).toEqual(["img"]);
    expect(rankActions([act1("t", "文本")], "添加文本", undefined, "添加, 更改").map((x) => x.id)).toEqual(["t"]);
    // Only a verb, or more than a command asks for: the request to the agent.
    expect(rankActions(ja, "挿入", undefined, verbs)).toEqual([]);
    expect(rankActions(ja, "赤いボタンを追加", undefined, verbs)).toEqual([]);
  });

  it("finds a shape by its everyday name, and offers to create a component", () => {
    const tools = [{ id: "rect", label: "Rectangle" }, { id: "ellipse", label: "Ellipse" }, { id: "polygon", label: "Polygon" }, { id: "pen", label: "Pen" }] as const;
    const en = buildPaletteActions({ ...base, tools, publishing: false });
    const it = buildPaletteActions({ ...base, tools, publishing: false }, translator("it"));
    for (const [q, id] of [["circle", "tool:ellipse"], ["square", "tool:rect"], ["triangle", "tool:polygon"], ["line", "tool:pen"], ["component", "edit:component"]]) expect(rankActions(en, q)[0]?.id, q).toBe(id);
    for (const [q, id] of [["cerchio", "tool:ellipse"], ["quadrato", "tool:rect"], ["linea", "tool:pen"], ["circle", "tool:ellipse"]]) expect(rankActions(it, q)[0]?.id, q).toBe(id);
  });

  it("finds the alignments by the names other design tools give them, in English and in Italian", () => {
    const o = { tools: [], chooseTool: () => {}, modes: [], publishing: false } as const;
    const first = (q: string, lang: "en" | "it") => rankActions(buildPaletteActions(o, translator(lang)), q)[0]?.id;
    for (const lang of ["en", "it"] as const) {
      expect(first("align horizontal centers", lang)).toBe("align:hcenter");
      expect(first("align center", lang)).toBe("align:hcenter");
      expect(first("align middle", lang)).toBe("align:middle");
      expect(first("distribute vertical spacing", lang)).toBe("align:distribute-v");
    }
    expect(first("allinea al centro", "it")).toBe("align:hcenter");
    expect(first("spaziatura orizzontale", "it")).toBe("align:distribute-h");
  });

  it("finds what a selection can become, and the names other design tools use", () => {
    const o = { tools: [{ id: "select" as const, label: "Select" }], chooseTool: () => {}, modes: ["design" as const, "flows" as const, "dev" as const], publishing: false };
    const en = buildPaletteActions(o);
    const want: [string, string][] = [
      ["frame selection", "edit:frame"], ["wrap in frame", "edit:frame"], ["auto layout", "edit:autolayout"], ["detach", "edit:detach"],
      ["union", "edit:union"], ["subtract", "edit:subtract"], ["flatten", "edit:flatten"], ["outline stroke", "edit:outline"], ["deselect", "select:none"],
      ["select parent", "select:parent"], ["select child", "select:children"], ["actual size", "zoom:100"], ["flexbox", "edit:autolayout"], ["fit page", "zoom:fit"], ["remove", "edit:delete"],
      ["move tool", "tool:select"], ["move to front", "arrange:front"], ["preview", "flow:present"], ["inspect", "mode:dev"],
    ];
    for (const [q, id] of want) expect(rankActions(en, q)[0]?.id, q).toBe(id);
    const it = buildPaletteActions(o, translator("it"));
    for (const [q, id] of [["deseleziona", "select:none"], ["dimensioni reali", "zoom:100"], ["anteprima", "flow:present"], ["rimuovi", "edit:delete"], ["unione", "edit:union"]]) expect(rankActions(it, q)[0]?.id, q).toBe(id);
    // With nothing selected none of them does anything, and none throws.
    for (const a of en.filter((x) => x.id.startsWith("edit:"))) if (!["edit:undo", "edit:redo", "edit:paste"].includes(a.id)) expect(() => a.run(), a.id).not.toThrow();
  });

  it("a command that cannot act on the selection says so", () => {
    const actions = buildPaletteActions({ ...base, publishing: false });
    const run = (id: string) => { useScene.setState({ notice: null }); actions.find((x) => x.id === id)!.run(); return useScene.getState().notice; };
    const scene = emptyScene("d", "Doc");
    const node = (id: string, kind: "rect" | "text", x: number): NodeLite => ({
      id, parentId: "p1", orderKey: id, name: id, visible: true, opacity: 1, x, y: 0, width: 10, height: 10, rotation: 0,
      fills: [], strokes: [], cornerRadius: 0, clipsContent: false, kind,
    });
    scene.pages = [{ id: "p1", name: "One" }];
    scene.nodes = scene.nodes.set("a", node("a", "rect", 0)).set("b", node("b", "rect", 40));
    const sync = { submit: (op: Op) => { useScene.getState().applyPending(op); useScene.getState().apply(op); } };
    useScene.getState().setSync(sync);
    useScene.getState().setScene(scene);
    useScene.setState({ currentPageId: "p1", selection: [], gesture: null });
    for (const id of ["edit:union", "align:left", "arrange:front", "edit:copy", "text:bold", "zoom:selection", "select:parent", "select:children"]) expect(run(id), id).toBe("Select something first.");
    useScene.setState({ canUndo: false, canRedo: false });
    expect(run("edit:undo")).toBe("Nothing to undo.");
    expect(run("edit:redo")).toBe("Nothing to redo.");
    // the page on screen is not a selection: it is deleted with nothing selected
    useScene.getState().setScene({ ...scene, pages: [...scene.pages, { id: "p2", name: "Two" }] });
    useScene.setState({ currentPageId: "p2" });
    expect(run("edit:delete-page")).toBeNull();
    expect(useScene.getState().scene!.pages.map((x) => x.id)).toEqual(["p1"]);
    expect(run("edit:delete-page")).toBe("This is the only page: it stays.");
    useScene.setState({ currentPageId: "p1" });
    // a rectangle is not an instance, and has no stroke
    useScene.setState({ selection: ["a"] });
    for (const id of ["edit:detach", "edit:outline", "edit:ungroup"]) expect(run(id), id).toBe("Nothing changed: this command has no effect on the selection.");
    // a rectangle has no words to underline, but it casts a shadow
    expect(run("text:underline")).toBe("Nothing changed: this command has no effect on the selection.");
    expect(run("edit:shadow")).toBeNull();
    expect(useScene.getState().scene!.nodes.at("a")!.effects?.map((e) => e.kind)).toEqual(["dropShadow"]);
    expect(run("edit:detach")).toBe("Nothing changed: this command has no effect on the selection.");
    // it goes as soon as it is no longer true: another selection, or a change
    useScene.setState({ selection: ["a", "b"] });
    expect(useScene.getState().notice).toBeNull();
    // or another mode: it stayed on top of what Develop shows
    expect(run("edit:detach")).toMatch(/^Nothing changed/);
    useFlowUi.setState({ mode: "dev" });
    expect(useScene.getState().notice).toBeNull();
    useFlowUi.setState({ mode: "design" });
    // one that acts stays quiet
    expect(run("align:left")).toBeNull();
    expect(useScene.getState().scene!.nodes.at("b")!.x).toBe(0);
    useScene.setState({ scene: null, selection: [], notice: null });
  });

  it("says when there was nothing to paste", async () => {
    useScene.getState().setScene({ ...emptyScene("d", "Doc"), pages: [{ id: "p1", name: "One" }] });
    useScene.setState({ notice: null, selection: [] });
    buildPaletteActions({ ...base, publishing: false }).find((x) => x.id === "edit:paste")!.run();
    await vi.waitFor(() => expect(useScene.getState().notice).toMatch(/^Nothing was pasted/));
    useScene.setState({ scene: null, notice: null });
  });

  it("lists every command while nothing is typed: the last ones are not cut off", () => {
    const many = Array.from({ length: 80 }, (_, i) => act1(`a${i}`, `Command ${i}`, "Edit"));
    expect(rankActions(many, "")).toHaveLength(80);
    expect(rankActions(many, "command")).toHaveLength(60);
  });

  it("offers align, distribute, group, delete and mask by name", () => {
    const actions = buildPaletteActions({ ...base, publishing: false });
    expect(rankActions(actions, "align").map((x) => x.id)).toEqual(expect.arrayContaining(["align:left", "align:right", "align:top", "align:bottom"]));
    expect(rankActions(actions, "distribute").map((x) => x.id)).toEqual(expect.arrayContaining(["align:distribute-h", "align:distribute-v"]));
    expect(rankActions(actions, "group")[0]?.id).toBe("edit:group");
    expect(rankActions(actions, "ungroup")[0]?.id).toBe("edit:ungroup");
    expect(rankActions(actions, "delete")[0]?.id).toBe("edit:delete");
    expect(rankActions(actions, "mask")[0]?.id).toBe("edit:mask");
    // With nothing selected they do nothing, and do not throw.
    useScene.setState({ scene: emptyScene("d", "D"), selection: [] });
    for (const id of ["edit:group", "edit:ungroup", "edit:delete", "edit:mask", "align:left"]) expect(() => actions.find((x) => x.id === id)!.run()).not.toThrow();
  });

  // "present" typed in the palette used to find only "Ask the agent": the player had no command.
  it("opens the prototype by the words people type for it, and says what is missing without a flow", () => {
    const actions = buildPaletteActions({ ...base, publishing: false });
    for (const q of ["present", "prototype", "try"]) expect(rankActions(actions, q)[0]?.id).toBe("flow:present");
    expect(buildPaletteActions({ ...base, modes: ["design"], publishing: true }).map((a) => a.id)).not.toContain("flow:present");
    const it0 = translator("it");
    expect(rankActions(buildPaletteActions({ ...base, publishing: false }, it0), "present")[0]?.id).toBe("flow:present");

    const scene = emptyScene("d", "D");
    useScene.setState({ scene, notice: null });
    useFlowUi.setState({ mode: "design", presenting: false });
    actions.find((a) => a.id === "flow:present")!.run();
    expect(useFlowUi.getState().mode).toBe("flows");
    expect(useFlowUi.getState().presenting).toBe(false);
    expect(useScene.getState().notice).toMatch(/Connect two screens first/);

    useScene.setState({ scene: { ...scene, flows: { f: { id: "f", name: "F", description: "", startId: "" } } }, notice: null });
    useFlowUi.setState({ mode: "design", presenting: false });
    actions.find((a) => a.id === "flow:present")!.run();
    expect(useFlowUi.getState().presenting).toBe(true);
    useFlowUi.setState({ mode: "design", presenting: false });
  });
});

describe("ActionsPalette", () => {
  beforeEach(() => { useActionsPalette.getState().setOpen(false); useScene.setState({ camera: { x: 0, y: 0, zoom: 1 } }); });
  afterEach(cleanup);

  it("does not open over another window", () => {
    const both = (other: boolean) => (
      <>
        <ActionsPalette actions={[act1("a", "Alpha")]} />
        <ModalOverlay isOpen={other}><Modal><Dialog aria-label="Other">x</Dialog></Modal></ModalOverlay>
      </>
    );
    const { rerender } = render(both(true));
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(useActionsPalette.getState().open).toBe(false);
    rerender(both(false));
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(screen.getByRole("dialog", { name: "Actions" })).toBeInTheDocument();
    // Its own key closes it, as before.
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(useActionsPalette.getState().open).toBe(false);
  });

  it("opens with Ctrl+K, filters as you type and runs the highlighted action on Enter", () => {
    const run = vi.fn();
    render(<ActionsPalette actions={[act1("a", "Rectangle", "Tools", run), act1("b", "Undo", "Edit")]} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, cancelable: true })); });
    const box = screen.getByRole("combobox", { name: /Search/ });
    fireEvent.change(box, { target: { value: "rect" } });
    expect(screen.getAllByRole("option")).toHaveLength(2);
    fireEvent.keyDown(box, { key: "Enter" });
    expect(run).toHaveBeenCalledTimes(1);
    expect(useActionsPalette.getState().open).toBe(false);
  });

  it("moves the highlight with the arrows and runs it on a click", () => {
    const runB = vi.fn();
    render(<ActionsPalette actions={[act1("a", "Zeta one"), act1("b", "Zeta two", "Tools", runB)]} />);
    act(() => useActionsPalette.getState().setOpen(true));
    const box = screen.getByRole("combobox", { name: /Search/ });
    fireEvent.change(box, { target: { value: "zeta" } });
    expect(screen.getByRole("option", { name: /Zeta one/ })).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(screen.getByRole("option", { name: /Zeta two/ })).toHaveAttribute("aria-selected", "true");
    fireEvent.click(screen.getByRole("option", { name: /Zeta two/ }));
    expect(runB).toHaveBeenCalled();
  });

  it("before anything is typed shows what was just used, then what people come for; the tools are last", () => {
    const list = [act1("tool:rect", "Rectangle"), act1("view:fit", "Fit", "View"), act1("doc:share", "Share…", "Document")];
    expect(restingActions(list, [], "Recent").map((a) => a.id)).toEqual(["doc:share", "view:fit", "tool:rect"]);
    localStorage.clear();
    render(<ActionsPalette actions={list} />);
    act(() => useActionsPalette.getState().setOpen(true));
    fireEvent.change(screen.getByRole("combobox", { name: /Search/ }), { target: { value: "fit" } });
    fireEvent.keyDown(screen.getByRole("combobox", { name: /Search/ }), { key: "Enter" });
    act(() => useActionsPalette.getState().setOpen(true));
    expect(screen.getAllByRole("option")[0]).toHaveTextContent("FitRecent");
    localStorage.clear();
  });

  it("says so when nothing matches", () => {
    render(<ActionsPalette actions={[act1("a", "Alpha")]} />);
    act(() => useActionsPalette.getState().setOpen(true));
    fireEvent.change(screen.getByRole("combobox", { name: /Search/ }), { target: { value: "zzz" } });
    expect(screen.getByText("No matching action")).toBeInTheDocument();
  });

  describe("asking the agent", () => {
    const written: string[] = [];
    beforeEach(() => {
      written.length = 0;
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: (x: string) => { written.push(x); return Promise.resolve(); } } });
    });

    it("offers the agent as the only row when no command matches, and copies a prompt with the request", async () => {
      const run = vi.fn();
      render(<ActionsPalette actions={[act1("a", "Alpha", "Tools", run)]} />);
      act(() => useActionsPalette.getState().setOpen(true));
      const box = screen.getByRole("combobox", { name: /Search/ });
      fireEvent.change(box, { target: { value: "make it pop" } });
      expect(screen.getAllByRole("option")).toHaveLength(1);
      expect(screen.getByRole("option", { name: /Ask the agent: make it pop/ })).toHaveAttribute("aria-selected", "true");
      await act(async () => { fireEvent.keyDown(box, { key: "Enter" }); });
      expect(written[0]).toContain("Request: make it pop");
      expect(run).not.toHaveBeenCalled();
      expect(useActionsPalette.getState().open).toBe(true); // stays open to confirm the copy
      expect(screen.getByRole("status")).toHaveTextContent("Copied");
    });

    it("keeps matching commands first, and Ctrl+Enter asks the agent anyway", async () => {
      const run = vi.fn();
      render(<ActionsPalette actions={[act1("a", "Rectangle", "Tools", run)]} />);
      act(() => useActionsPalette.getState().setOpen(true));
      const box = screen.getByRole("combobox", { name: /Search/ });
      fireEvent.change(box, { target: { value: "rect" } });
      const rows = screen.getAllByRole("option");
      expect(rows).toHaveLength(2);
      expect(rows[0]).toHaveTextContent("Rectangle");
      await act(async () => { fireEvent.keyDown(box, { key: "Enter", ctrlKey: true }); });
      expect(run).not.toHaveBeenCalled();
      expect(written[0]).toContain("Request: rect");
    });

    it("has no agent row for an empty query", () => {
      render(<ActionsPalette actions={[act1("a", "Alpha")]} />);
      act(() => useActionsPalette.getState().setOpen(true));
      expect(screen.getByRole("option", { name: /Alpha/ })).toBeInTheDocument();
      expect(screen.queryByRole("option", { name: /Ask the agent/ })).toBeNull();
    });
  });

  it("also finds the document's own commands, next to the tools it was given", () => {
    render(<ActionsPalette actions={[act1("a", "Rectangle")]} />);
    act(() => useActionsPalette.getState().setOpen(true));
    fireEvent.change(screen.getByRole("combobox", { name: /Search/ }), { target: { value: "share" } });
    expect(screen.getByRole("option", { name: /Share…/ })).toBeInTheDocument();
  });
});

describe("the palette in another language", () => {
  const base = { tools: [{ id: "select" as const, label: "Select" }, { id: "text" as const, label: "Text" }], chooseTool: () => {}, modes: ["design" as const, "flows" as const], publishing: true };
  beforeEach(() => { useActionsPalette.getState().setOpen(false); });
  afterEach(() => { cleanup(); act(() => { useLanguage.getState().set("system"); }); });

  it("builds the entries in the translator's language and keeps the English text beside them", () => {
    const byId = Object.fromEntries(buildPaletteActions(base, translator("it")).map((a) => [a.id, a]));
    expect(byId["tool:select"]).toMatchObject({ label: "Seleziona", group: "Strumenti", alt: { label: "Select", group: "Tools" } });
    expect(byId["mode:flows"]).toMatchObject({ label: "Vai a Flussi", group: "Modalità", alt: { label: "Go to Flows", group: "Modes" } });
    expect(byId["zoom:in"]).toMatchObject({ label: "Ingrandisci", group: "Vista" });
    expect(byId["panel:left"].label).toBe("Mostra o nascondi il pannello sinistro");
    expect(byId["dock:layers"]).toMatchObject({ label: "Mostra Livelli", group: "Pannelli", alt: { label: "Show Layers", group: "Panels" } });
    expect(byId["edit:undo"]).toMatchObject({ label: "Annulla", group: "Modifica", alt: { label: "Undo", group: "Edit" } });
    // English is the default and carries no second text.
    const en = buildPaletteActions(base).find((a) => a.id === "edit:undo")!;
    expect(en).toMatchObject({ label: "Undo", group: "Edit" });
    expect(en.alt).toBeUndefined();
  });

  it("ranks on the translated text first and still finds an action by its English name", () => {
    const list = buildPaletteActions(base, translator("it"));
    expect(rankActions(list, "ingrand").map((a) => a.id)).toEqual(["zoom:in"]);
    expect(rankActions(list, "zoom in").map((a) => a.id)).toEqual(["zoom:in"]); // "Ingrandisci" does not contain it: found by `alt`
    expect(rankActions(list, "pannelli").map((a) => a.id)).toContain("dock:styles"); // the translated group
    expect(rankActions(list, "panels").map((a) => a.id)).toContain("dock:styles"); // the English group
    expect(rankActions(list, "zzz")).toEqual([]);
  });

  it("Italian: shows translated rows, finds them by an Italian word and by the English one", () => {
    act(() => { useLanguage.getState().set("it"); });
    const run = vi.fn();
    const list = buildPaletteActions({ ...base, chooseTool: run }, translator("it"));
    render(<ActionsPalette actions={list} />);
    act(() => useActionsPalette.getState().setOpen(true));
    const box = screen.getByRole("combobox", { name: "Cerca azioni" });
    // every row is Italian, the document's own commands included
    expect(screen.getByRole("option", { name: /Annulla/ })).toHaveTextContent("Modifica");
    expect(screen.getByRole("option", { name: /Condividi…/ })).toHaveTextContent("Documento");
    expect(screen.queryByRole("option", { name: /^Undo/ })).toBeNull();
    // an Italian word
    fireEvent.change(box, { target: { value: "selez" } });
    expect(screen.getAllByRole("option")[0]).toHaveTextContent("Seleziona");
    // the English word still finds it, and the row stays Italian
    fireEvent.change(box, { target: { value: "select" } });
    expect(screen.getAllByRole("option")[0]).toHaveTextContent("Seleziona");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(run).toHaveBeenCalledWith("select");
    // a document command by its English name
    act(() => useActionsPalette.getState().setOpen(true));
    fireEvent.change(screen.getByRole("combobox", { name: "Cerca azioni" }), { target: { value: "share" } });
    expect(screen.getAllByRole("option")[0]).toHaveTextContent("Condividi…");
  });
});

describe("the palette for a link that cannot edit", () => {
  afterEach(() => { useAccess.setState({ role: null }); useActionsPalette.setState({ open: false }); cleanup(); });

  it("offers what looks and leaves, not what changes the document", () => {
    expect(offeredTo("view", "edit:duplicate")).toBe(false);
    expect(offeredTo("view", "arrange:front")).toBe(false);
    expect(offeredTo("view", "text:bold")).toBe(false);
    expect(offeredTo("view", "doc:rename")).toBe(false);
    expect(offeredTo("view", "doc:variables")).toBe(false);
    expect(offeredTo("view", "menu:import-svg")).toBe(false);
    expect(offeredTo("view", "edit:undo")).toBe(false);
    expect(offeredTo("comment", "edit:undo")).toBe(true);
    for (const id of ["zoom:in", "edit:selectAll", "doc:home", "doc:share", "doc:find", "export:pdf", "export-page:png", "theme:dark", "lang:it", "menu:links"]) {
      expect(offeredTo("view", id), id).toBe(true);
    }
    expect(offeredTo("edit", "edit:duplicate")).toBe(true);
    expect(offeredTo(null, "menu:import-svg")).toBe(true);
  });

  // Over every command the editor builds: a new family of ids ("align:") was once offered to a view link.
  it("offers a view link only the commands that leave the document alone", () => {
    for (const publishing of [false, true]) {
      const ids = buildPaletteActions({ tools: [], chooseTool: () => {}, modes: ["design", "flows", "dev"], publishing }).map((a) => a.id);
      const offered = ids.filter((id) => offeredTo("view", id));
      expect(offered.filter((id) => !/^(mode|zoom|panel|rail|view|dock|select|export-page|flow):/.test(id)).sort()).toEqual(["edit:copy", "edit:selectAll"]);
      expect(ids.filter((id) => !offeredTo("edit", id))).toEqual([]);
    }
  });

  it("offers nothing that changes the drawing in Develop, where the code covers the page", () => {
    const ids = buildPaletteActions({ tools: [], chooseTool: () => {}, modes: ["design", "flows", "dev"], publishing: false }).map((a) => a.id);
    expect(ids.filter((id) => /^(edit|text|arrange|align):/.test(id) && offeredIn("dev", id)).sort()).toEqual(["edit:redo", "edit:undo"]);
    for (const m of ["design", "flows", "board"] as const) expect(ids.every((id) => offeredIn(m, id))).toBe(true);
    for (const id of ["mode:design", "zoom:fit", "export:pdf", "doc:share"]) expect(offeredIn("dev", id)).toBe(true);
  });

  it("does not list a refused command", () => {
    useAccess.setState({ role: "view" });
    useActionsPalette.setState({ open: true });
    render(<ActionsPalette actions={[{ id: "edit:duplicate", label: "Duplicate", group: "Edit", run: () => {} }, { id: "zoom:in", label: "Zoom in", group: "View", run: () => {} }]} />);
    const rows = screen.getAllByRole("option").map((o) => o.textContent);
    expect(rows.some((r) => r?.includes("Zoom in"))).toBe(true);
    expect(rows.some((r) => r?.includes("Duplicate"))).toBe(false);
  });
});
