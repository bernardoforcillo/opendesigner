import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Code, ConnectError } from "@connectrpc/connect";
import { Home, type HomeClient } from "@/home/Home";
import { DESIGN_TEMPLATES, PUBLISHING_TEMPLATES, TEMPLATES } from "@/templates/catalog";
import { useLanguage } from "@/i18n";
import { storedToken } from "@/rpc/access";
import { VERTICAL_LIST } from "@/verticals";
import { en } from "@/i18n/locales/en";

const tpl = (id: string) => TEMPLATES.find((t) => t.id === id)!;

const ID_A = "0f8b1c3e-5a52-4c7d-9a1e-2b3c4d5e6f70";
const ID_B = "1a2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c80";
const NOW = Date.UTC(2026, 5, 15, 12, 0, 0);
const sec = (agoSeconds: number) => BigInt(Math.floor(NOW / 1000) - agoSeconds);

function makeClient(docs: { id: string; name: string; updatedAt: bigint; screens: number; flows: number }[] = []) {
  const list = docs.map((d) => ({ ...d }));
  const client: HomeClient = {
    listDocuments: vi.fn(async () => ({ docs: [...list] })),
    createDocument: vi.fn(async () => ({ id: "new-doc" })),
    openDocument: vi.fn(async () => ({ snapshot: { pages: [{ id: "page1" }] } })),
    submitOp: vi.fn(async () => ({})),
    renameDocument: vi.fn(async (r: { docId: string; name: string }) => {
      const d = list.find((x) => x.id === r.docId);
      if (d) d.name = r.name;
      return {};
    }),
    deleteDocument: vi.fn(async (r: { docId: string }) => {
      list.splice(list.findIndex((x) => x.id === r.docId), 1);
      return {};
    }),
  };
  return client;
}

const DOCS = [
  { id: ID_A, name: "Old", updatedAt: sec(5 * 86400), screens: 2, flows: 1 },
  { id: ID_B, name: "Recent", updatedAt: sec(120), screens: 0, flows: 0 },
];

describe("Home", () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  it("without documents it shows the empty state and the templates", async () => {
    render(<Home client={makeClient()} navigate={() => {}} now={() => NOW} />);
    expect(await screen.findByText("No documents yet")).toBeInTheDocument();
    for (const { name } of TEMPLATES) {
      expect(screen.getByRole("button", { name: `Create from template: ${name}` })).toBeInTheDocument();
    }
  });

  it("puts your documents before the templates once you have some, and the templates first on a first visit", async () => {
    const order = () => screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent?.replace(/\d+$/, "").trim());
    const first = render(<Home client={makeClient()} navigate={() => {}} now={() => NOW} />);
    await screen.findByText("No documents yet");
    expect(order().slice(0, 2)).toEqual(["Start from a template", "Your documents"]);
    first.unmount();
    render(<Home client={makeClient(DOCS)} navigate={() => {}} now={() => NOW} />);
    await screen.findAllByRole("article");
    expect(order().slice(0, 2)).toEqual(["Your documents", "Start from a template"]);
  });

  it("lists the documents from the most recent, with last edit and counts", async () => {
    render(<Home client={makeClient(DOCS)} navigate={() => {}} now={() => NOW} />);
    const cards = await screen.findAllByRole("article");
    expect(cards).toHaveLength(2);
    expect(within(cards[0]).getByText("Recent")).toBeInTheDocument();
    expect(within(cards[0]).getByText("Edited 2 min ago")).toBeInTheDocument();
    expect(within(cards[0]).getByText("0 screens · 0 flows")).toBeInTheDocument();
    expect(within(cards[1]).getByText("Old")).toBeInTheDocument();
    expect(within(cards[1]).getByText("Edited 5 days ago")).toBeInTheDocument();
    expect(within(cards[1]).getByText("2 screens · 1 flow")).toBeInTheDocument();
  });

  it("every card is a real link to /doc/<id> (it opens, even in a new tab)", async () => {
    render(<Home client={makeClient(DOCS)} navigate={() => {}} now={() => NOW} />);
    const link = await screen.findByRole("link", { name: "Open Old" });
    expect(link).toHaveAttribute("href", `/doc/${ID_A}`);
  });

  it("'New document' creates an empty document and opens it", async () => {
    const client = makeClient();
    const navigate = vi.fn();
    render(<Home client={client} navigate={navigate} now={() => NOW} />);
    await screen.findByText("No documents yet");
    await userEvent.click(screen.getByRole("button", { name: "New document" }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/doc/new-doc"));
    expect(client.createDocument).toHaveBeenCalledTimes(1);
    expect(client.submitOp).not.toHaveBeenCalled();
  });

  it("a template creates the document, sends it the ops and opens it", async () => {
    const client = makeClient();
    const navigate = vi.fn();
    render(<Home client={client} navigate={navigate} now={() => NOW} />);
    await userEvent.click(await screen.findByRole("button", { name: `Create from template: ${tpl("checkout").name}` }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/doc/new-doc"));
    expect(client.createDocument).toHaveBeenCalledWith({ name: tpl("checkout").docName });
    expect((client.submitOp as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(50);
  });

  it("if the template is not fully applied it says so and stays in Home", async () => {
    const client = makeClient();
    (client.submitOp as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("disk full"));
    const navigate = vi.fn();
    render(<Home client={client} navigate={navigate} now={() => NOW} />);
    await userEvent.click(await screen.findByRole("button", { name: `Create from template: ${tpl("onboarding").name}` }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/was not fully applied \(disk full\)/);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("renames a card: Enter confirms and calls the server", async () => {
    const client = makeClient(DOCS);
    render(<Home client={client} navigate={() => {}} now={() => NOW} />);
    const card = (await screen.findAllByRole("article"))[0];
    await userEvent.click(within(card).getByRole("button", { name: "Actions for Recent" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Rename" }));
    const input = await screen.findByRole("textbox", { name: "Document name" });
    await userEvent.clear(input);
    await userEvent.type(input, "New name{Enter}");
    await waitFor(() => expect(client.renameDocument).toHaveBeenCalledWith({ docId: ID_B, name: "New name" }));
    expect(await screen.findByText("New name")).toBeInTheDocument();
  });

  it("duplicates a card: the copy is asked of the server under the name with (copy), and shows in the list without leaving the Home", async () => {
    const client = makeClient(DOCS);
    const navigate = vi.fn();
    client.branchDocument = vi.fn(async (r: { docId: string; versionId: string; name: string }) => {
      (client.listDocuments as ReturnType<typeof vi.fn>).mockResolvedValue({ docs: [...DOCS, { id: "copy-1", name: r.name, updatedAt: sec(1), screens: 0, flows: 0 }] });
      return {};
    });
    render(<Home client={client} navigate={navigate} now={() => NOW} />);
    const card = (await screen.findAllByRole("article"))[0];
    await userEvent.click(within(card).getByRole("button", { name: "Actions for Recent" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Duplicate" }));
    await waitFor(() => expect(client.branchDocument).toHaveBeenCalledWith({ docId: ID_B, versionId: "", name: "Recent (copy)" }));
    expect(await screen.findByText("Recent (copy)")).toBeInTheDocument();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("says so when the copy fails, and offers no Duplicate where the client cannot make one", async () => {
    const client = makeClient(DOCS);
    client.branchDocument = vi.fn(async () => { throw new Error("disk full"); });
    const { unmount } = render(<Home client={client} navigate={() => {}} now={() => NOW} />);
    await userEvent.click(within((await screen.findAllByRole("article"))[0]).getByRole("button", { name: "Actions for Recent" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Duplicate" }));
    expect(await screen.findByText(/Could not duplicate “Recent” \(.*disk full.*\)\./)).toBeInTheDocument();
    unmount();
    render(<Home client={makeClient(DOCS)} navigate={() => {}} now={() => NOW} />);
    await userEvent.click(within((await screen.findAllByRole("article"))[0]).getByRole("button", { name: "Actions for Recent" }));
    expect(await screen.findByRole("menuitem", { name: "Rename" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Duplicate" })).not.toBeInTheDocument();
  });

  it("Esc cancels the rename without calling the server", async () => {
    const client = makeClient(DOCS);
    render(<Home client={client} navigate={() => {}} now={() => NOW} />);
    const card = (await screen.findAllByRole("article"))[0];
    await userEvent.click(within(card).getByRole("button", { name: "Actions for Recent" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Rename" }));
    const input = await screen.findByRole("textbox", { name: "Document name" });
    await userEvent.type(input, "xyz{Escape}");
    expect(client.renameDocument).not.toHaveBeenCalled();
    expect(screen.getByText("Recent")).toBeInTheDocument();
  });

  it("deleting asks for confirmation: Cancel touches nothing, Delete deletes", async () => {
    const client = makeClient(DOCS);
    render(<Home client={client} navigate={() => {}} now={() => NOW} />);
    const card = (await screen.findAllByRole("article"))[1];
    await userEvent.click(within(card).getByRole("button", { name: "Actions for Old" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/Delete “/)).toHaveTextContent("Old");
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(client.deleteDocument).not.toHaveBeenCalled();

    await userEvent.click(within(card).getByRole("button", { name: "Actions for Old" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(client.deleteDocument).toHaveBeenCalledWith({ docId: ID_A }));
    await waitFor(() => expect(screen.queryByText("Old")).not.toBeInTheDocument());
  });

  it("if the server rejects the deletion (open document) the dialog stays and explains why", async () => {
    const client = makeClient(DOCS);
    (client.deleteDocument as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("the document is open in an editor"));
    render(<Home client={client} navigate={() => {}} now={() => NOW} />);
    const card = (await screen.findAllByRole("article"))[0];
    await userEvent.click(within(card).getByRole("button", { name: "Actions for Recent" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("open in an editor");
    expect(screen.getByText("Recent")).toBeInTheDocument();
  });

  it("the server's 'in use' refusal is said plainly, without the protocol's code", async () => {
    const client = makeClient(DOCS);
    (client.deleteDocument as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new ConnectError("the document is open in an editor: close it before deleting it", Code.FailedPrecondition));
    render(<Home client={client} navigate={() => {}} now={() => NOW} />);
    const card = (await screen.findAllByRole("article"))[0];
    await userEvent.click(within(card).getByRole("button", { name: "Actions for Recent" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("This document is open in an editor. Close it there, then delete it.");
    expect(alert).not.toHaveTextContent("failed_precondition");
  });

  it("the 'join' field accepts a full link and opens that document", async () => {
    const navigate = vi.fn();
    render(<Home client={makeClient()} navigate={navigate} now={() => NOW} />);
    const field = await screen.findByLabelText("Link to a shared document");
    const join = screen.getByRole("button", { name: "Join" });
    expect(join).toBeDisabled();
    await userEvent.type(field, `http://192.168.1.7:8080/doc/${ID_A.toUpperCase()}{Enter}`);
    expect(navigate).toHaveBeenCalledWith(`/doc/${ID_A}`);
  });

  it("a pasted share link keeps its key, so a protected document opens", async () => {
    const navigate = vi.fn();
    render(<Home client={makeClient()} navigate={navigate} now={() => NOW} />);
    const field = await screen.findByLabelText("Link to a shared document");
    fireEvent.change(field, { target: { value: `http://192.168.1.7:8080/doc/${ID_A}?k=the-key` } });
    await userEvent.click(screen.getByRole("button", { name: "Join" }));
    expect(navigate).toHaveBeenCalledWith(`/doc/${ID_A}`);
    expect(storedToken(ID_A)).toBe("the-key");
  });

  it("an invalid link shows the error and does not navigate", async () => {
    const navigate = vi.fn();
    render(<Home client={makeClient()} navigate={navigate} now={() => NOW} />);
    const field = await screen.findByLabelText("Link to a shared document");
    await userEvent.type(field, "hello{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("That is not a valid opendesigner link.");
    expect(navigate).not.toHaveBeenCalled();
    // typing again clears the error
    await userEvent.type(field, "x");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("if the list cannot be read it says so, without hiding the templates", async () => {
    const client = makeClient();
    (client.listDocuments as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("server down"));
    render(<Home client={client} navigate={() => {}} now={() => NOW} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("server down");
    expect(screen.getByRole("button", { name: `Create from template: ${tpl("blank").name}` })).toBeInTheDocument();
  });

  describe("verticals", () => {
    it("starts on the product vertical and offers its templates", async () => {
      render(<Home client={makeClient()} navigate={() => {}} now={() => NOW} />);
      await screen.findByText("No documents yet");
      expect(screen.getByRole("radio", { name: /Design × Development/ })).toHaveAttribute("aria-checked", "true");
      expect(screen.getByRole("button", { name: "Create from template: Onboarding" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Create from template: Book" })).toBeNull();
    });

    it("switching to Publishing shows its templates and journey, and remembers the choice", async () => {
      const first = render(<Home client={makeClient()} navigate={() => {}} now={() => NOW} />);
      await screen.findByText("No documents yet");
      await userEvent.click(screen.getByRole("radio", { name: "Publishing" }));
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("What do you want to publish?");
      for (const n of ["Blank publication", "Book", "Magazine", "Report"]) {
        expect(screen.getByRole("button", { name: `Create from template: ${n}` })).toBeInTheDocument();
      }
      expect(screen.queryByRole("button", { name: "Create from template: Onboarding" })).toBeNull();
      expect(within(screen.getByRole("list", { name: "The journey" })).getByText("Export")).toBeInTheDocument();
      first.unmount();
      render(<Home client={makeClient()} navigate={() => {}} now={() => NOW} />);
      expect(await screen.findByRole("radio", { name: "Publishing" })).toHaveAttribute("aria-checked", "true");
    });

    it("a template of a vertical creates the document with that vertical; 'New document' is that vertical's blank", async () => {
      const client = makeClient();
      const navigate = vi.fn();
      render(<Home client={client} navigate={navigate} now={() => NOW} />);
      await screen.findByText("No documents yet");
      await userEvent.click(screen.getByRole("radio", { name: "Publishing" }));
      await userEvent.click(screen.getByRole("button", { name: "Create from template: Book" }));
      await waitFor(() => expect(navigate).toHaveBeenCalledWith("/doc/new-doc"));
      expect(client.createDocument).toHaveBeenCalledWith({ name: "Untitled book", vertical: "publishing" });
      // The book's setup (pages, styles, settings) went over as ops after the document was created.
      const kinds = (client.submitOp as ReturnType<typeof vi.fn>).mock.calls.map((c) => (c[0] as { op: { kind: { case: string } } }).op.kind.case);
      expect(kinds[0]).toBe("setDocSettings");
      expect(kinds).toContain("updatePage");
      expect(kinds).toContain("createPage");
      expect(kinds).toContain("setTextStyleDef");

      // (After navigating the Home goes away; a new one starts the blank document of the remembered vertical.)
      cleanup();
      const again = makeClient();
      const navigate2 = vi.fn();
      render(<Home client={again} navigate={navigate2} now={() => NOW} />);
      await userEvent.click(await screen.findByRole("button", { name: "New document" }));
      await waitFor(() => expect(navigate2).toHaveBeenCalled());
      expect(again.createDocument).toHaveBeenCalledWith({ name: "Untitled publication", vertical: "publishing" });
    });

    it("shows the most recent documents and the rest on request, so the templates stay in reach", async () => {
      const docs = Array.from({ length: 11 }, (_, i) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, name: `Doc ${i}`, updatedAt: sec(60 * (i + 1)), screens: 1, flows: 0 }));
      render(<Home client={makeClient(docs)} navigate={() => {}} now={() => NOW} />);
      expect(await screen.findAllByRole("article")).toHaveLength(8);
      expect(screen.getByText("11")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Show all 11 documents" }));
      expect(screen.getAllByRole("article")).toHaveLength(11);
      expect(screen.queryByRole("button", { name: /Show all/ })).not.toBeInTheDocument();
    });

    it("finds a document by name among all of them, not only the recent ones", async () => {
      const docs = Array.from({ length: 11 }, (_, i) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, name: i === 10 ? "Old Invoice" : `Doc ${i}`, updatedAt: sec(60 * (i + 1)), screens: 1, flows: 0 }));
      render(<Home client={makeClient(docs)} navigate={() => {}} now={() => NOW} />);
      await screen.findAllByRole("article");
      expect(screen.queryByText("Old Invoice")).not.toBeInTheDocument();
      fireEvent.change(screen.getByRole("searchbox", { name: "Find a document" }), { target: { value: "invoice" } });
      expect(screen.getAllByRole("article")).toHaveLength(1);
      expect(screen.getByText("Old Invoice")).toBeInTheDocument();
      // The words in another order, with spaces to spare: still that document.
      fireEvent.change(screen.getByRole("searchbox", { name: "Find a document" }), { target: { value: "  invoice   old " } });
      expect(screen.getAllByRole("article")).toHaveLength(1);
      expect(screen.getByText("Old Invoice")).toBeInTheDocument();
      // An accent too many does not hide it, nor would one missing.
      fireEvent.change(screen.getByRole("searchbox", { name: "Find a document" }), { target: { value: "invoicé" } });
      expect(screen.getAllByRole("article")).toHaveLength(1);
      // One word that is not in the name: no match, however many others are.
      fireEvent.change(screen.getByRole("searchbox", { name: "Find a document" }), { target: { value: "old receipt" } });
      expect(screen.queryByRole("article")).not.toBeInTheDocument();
      fireEvent.change(screen.getByRole("searchbox", { name: "Find a document" }), { target: { value: "zzz" } });
      expect(screen.queryByRole("article")).not.toBeInTheDocument();
      expect(screen.getByText("No document is called like that.")).toBeInTheDocument();
    });

    it("Ctrl+K and / go to the search; / typed in another field is just a slash", async () => {
      const docs = Array.from({ length: 11 }, (_, i) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, name: `Doc ${i}`, updatedAt: sec(60 * (i + 1)), screens: 1, flows: 0 }));
      render(<Home client={makeClient(docs)} navigate={() => {}} now={() => NOW} />);
      await screen.findAllByRole("article");
      const find = screen.getByRole("searchbox", { name: "Find a document" });
      expect(find).not.toHaveFocus();
      fireEvent.keyDown(window, { key: "k", ctrlKey: true });
      expect(find).toHaveFocus();
      find.blur();
      fireEvent.keyDown(document.body, { key: "/" });
      expect(find).toHaveFocus();
      const link = screen.getByRole("textbox", { name: "Link to a shared document" });
      link.focus();
      fireEvent.keyDown(link, { key: "/" });
      expect(link).toHaveFocus();
    });

    it("offers no search while every document is on screen", async () => {
      render(<Home client={makeClient([{ id: ID_A, name: "A", updatedAt: sec(60), screens: 1, flows: 0 }])} navigate={() => {}} now={() => NOW} />);
      await screen.findAllByRole("article");
      expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    });

    it("document cards say what kind of document they are", async () => {
      const docs = [
        { id: ID_A, name: "A book", updatedAt: sec(60), screens: 0, flows: 0, vertical: "publishing" },
        { id: ID_B, name: "An app", updatedAt: sec(120), screens: 3, flows: 1 },
      ];
      render(<Home client={makeClient(docs as never)} navigate={() => {}} now={() => NOW} />);
      const cards = await screen.findAllByRole("article");
      // said once, in words of the interface: the raw vertical id is not printed beside it
      expect(within(cards[0]).queryByText("publishing")).not.toBeInTheDocument();
      expect(within(cards[0]).getByText("Publication")).toBeInTheDocument();
      expect(within(cards[1]).getByText("3 screens · 1 flow")).toBeInTheDocument();
    });

    it("shows the books of a publishing workspace, and nothing for the other kinds of work", async () => {
      const books = {
        listBooks: vi.fn(async () => ({ books: [{ id: "bk", name: "Novel", docIds: [ID_A], styleSourceId: "", startNumber: 0 }] })),
        getBook: vi.fn(async () => ({ chapters: [{ docId: ID_A, name: "Old", pages: 1, firstPageNumber: 1, missing: false, numbered: true, stylesBehind: 0 }] })),
      };
      const client = { ...makeClient(DOCS), ...books } as HomeClient;
      localStorage.setItem("od.homeVertical", "publishing");
      render(<Home client={client} navigate={() => {}} now={() => NOW} />);
      expect(await screen.findByRole("article", { name: "Novel" }, { timeout: 5000 })).toBeInTheDocument();
      cleanup();

      localStorage.setItem("od.homeVertical", "design");
      render(<Home client={client} navigate={() => {}} now={() => NOW} />);
      await screen.findAllByRole("article");
      expect(screen.queryByRole("article", { name: "Novel" })).toBeNull();
    });
  });
});

describe("Home templates in another language", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    cleanup();
    act(() => { useLanguage.getState().set("system"); });
  });

  it("the name and tagline of every template, the blank ones included, are catalog keys", () => {
    for (const t of [...TEMPLATES, ...PUBLISHING_TEMPLATES, ...DESIGN_TEMPLATES]) {
      expect(en, t.name).toHaveProperty([t.name]);
      expect(en, t.tagline).toHaveProperty([t.tagline]);
    }
  });

  it("Italian: the template cards show translated names and taglines", async () => {
    act(() => { useLanguage.getState().set("it"); });
    render(<Home client={makeClient()} navigate={() => {}} now={() => NOW} />);
    await screen.findByText("Ancora nessun documento");
    const blank = screen.getByRole("button", { name: "Crea dal modello: Vuoto" });
    expect(within(blank).getByRole("heading", { level: 3 })).toHaveTextContent("Vuoto");
    expect(blank).toHaveTextContent("Una lavagna vuota: disegni tu.");
    expect(screen.getByRole("button", { name: "Crea dal modello: Accesso e registrazione" })).toHaveTextContent("Accesso e registrazione");
    await userEvent.click(screen.getByRole("radio", { name: "Editoria" }));
    expect(screen.getByRole("button", { name: "Crea dal modello: Pubblicazione vuota" })).toHaveTextContent("Un foglio A4 con margini: lo impagini tu.");
  });

  it("the name, headline, intro and journey of every vertical are catalog keys", () => {
    for (const v of VERTICAL_LIST) {
      for (const key of [v.name, v.headline, v.intro, ...v.journey.map((s) => s.label), ...Object.values(v.modeLabels)]) {
        expect(en, key).toHaveProperty([key]);
      }
    }
  });

  it("Italian: the kinds of document, the headline and the journey", async () => {
    act(() => { useLanguage.getState().set("it"); });
    render(<Home client={makeClient()} navigate={() => {}} now={() => NOW} />);
    await screen.findByText("Ancora nessun documento");
    const kinds = screen.getByRole("radiogroup", { name: "Tipo di documento" });
    expect(within(kinds).getAllByRole("radio").map((r) => r.textContent?.trim())).toEqual(["Editoria", "Design", "Design × Sviluppo"]);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Che cosa vuoi progettare oggi?");
    expect(screen.getByText(/^Parti da un modello o da una lavagna vuota: disegna le schermate/)).toBeInTheDocument();
    const steps = () => within(screen.getByRole("list", { name: "Il percorso" })).getAllByRole("listitem").map((li) => li.textContent?.trim());
    expect(steps()).toEqual(["Design", "Flussi", "Prova", "Sviluppo", "Esporta"]);

    await userEvent.click(within(kinds).getByRole("radio", { name: "Editoria" }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Che cosa vuoi pubblicare?");
    expect(steps()).toEqual(["Impostazione", "Layout", "Stili", "Flusso", "Esporta"]);
  });

  it("Italian: a document's menu and the delete dialog; the document's name stays as written", async () => {
    act(() => { useLanguage.getState().set("it"); });
    const client = makeClient(DOCS);
    render(<Home client={client} navigate={() => {}} now={() => NOW} />);
    const card = (await screen.findAllByRole("article"))[1];
    await userEvent.click(within(card).getByRole("button", { name: "Azioni per Old" }));
    expect(await screen.findByRole("menuitem", { name: "Rinomina" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("menuitem", { name: "Elimina" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByRole("heading")).toHaveTextContent("Eliminare “Old”?");
    expect(dialog).toHaveTextContent("Il documento sparisce dall’elenco. I file restano nella cartella .trash dell’area di lavoro, quindi si può ancora recuperare a mano.");
    await userEvent.click(within(dialog).getByRole("button", { name: "Elimina" }));
    await waitFor(() => expect(client.deleteDocument).toHaveBeenCalledWith({ docId: ID_A }));
  });

  it("Italian: a failed start says what happened around the server's own message", async () => {
    act(() => { useLanguage.getState().set("it"); });
    const client = makeClient();
    client.createDocument = vi.fn(async () => { throw new Error("disk full"); });
    render(<Home client={client} navigate={() => {}} now={() => NOW} />);
    await screen.findByText("Ancora nessun documento");
    await userEvent.click(screen.getByRole("button", { name: "Crea dal modello: Vuoto" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Impossibile creare il documento: disk full");
    expect(screen.getByRole("button", { name: "Chiudi l’avviso" })).toBeInTheDocument();
  });
});
