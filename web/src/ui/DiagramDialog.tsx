import { showWholeSelection } from "@/canvas/zoomCommands";
import { useEffect, useState } from "react";
import { useT } from "@/i18n";
import { Dialog, Modal, ModalOverlay } from "react-aria-components";
import { clearCenter, DiagramError, insertDiagram, renderDiagram, selectedDiagram } from "@/diagram/insert";
import { viewportCenter } from "@/tools/svgImport";

// CREATE (OR EDIT) A DIAGRAM: you write or paste Mermaid text -- a
// flowchart or a UML diagram (classes, sequence, states) -- and the canvas
// draws it at the center of the view as a group of normal shapes: editable,
// exportable, a single undo step. With a diagram selected the dialog
// opens on its text and "Update" redraws it in its place.

const EXAMPLES: { label: string; source: string }[] = [
  {
    label: "Flowchart",
    source: `flowchart TD
  A[Start] --> B{Registered user?}
  B -->|yes| C[Log in]
  B -->|no| D[Sign up]
  D --> C
  C --> E([End])`,
  },
  {
    label: "UML classes",
    source: `classDiagram
  class Animal {
    <<abstract>>
    +String name
    +eat() void
  }
  class Duck {
    +swim()
  }
  Animal <|-- Duck
  Owner "1" --> "*" Animal : owns`,
  },
  {
    label: "UML sequence",
    source: `sequenceDiagram
  autonumber
  actor U as User
  participant A as App
  participant S as Server
  U->>A: Log in
  A->>+S: POST /login
  S-->>-A: token
  alt valid credentials
    A-->>U: Welcome
  else error
    A-->>U: Try again
  end`,
  },
  {
    label: "UML states",
    source: `stateDiagram-v2
  [*] --> Draft
  Draft --> InReview : submit
  InReview --> Draft : reject
  InReview --> Published : approve
  Published --> [*]
  note right of InReview : two reviewers`,
  },
  {
    label: "Entities",
    source: `erDiagram
  CUSTOMER ||--o{ ORDER : places
  ORDER ||--|{ LINE_ITEM : contains
  CUSTOMER {
    string name
    string email PK
  }
  ORDER {
    int id PK
    date placed
  }`,
  },
];

export function DiagramDialog({ isOpen, onOpenChange }: { isOpen: boolean; onOpenChange: (open: boolean) => void }) {
  const { t, tx } = useT();
  const [source, setSource] = useState("");
  const [start, setStart] = useState("");
  // What was written is not thrown away by a click beside the window, or by Escape: there is Cancel for that.
  const changed = source.trim() !== "" && source !== start && !EXAMPLES.some((x) => x.source === source);
  const [editId, setEditId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // On open: if a diagram is selected we start from its text.
  useEffect(() => {
    if (!isOpen) return;
    const d = selectedDiagram();
    setEditId(d?.id ?? null);
    setSource(d?.source ?? "");
    setStart(d?.source ?? "");
    setError(null);
  }, [isOpen]);

  const create = async () => {
    setBusy(true);
    try {
      const res = await renderDiagram(source);
      const id = insertDiagram(res, clearCenter(viewportCenter(), res), editId ?? undefined);
      if (id === null) {
        setError(t("cannot insert the diagram (no document is open, or another edit is in progress)"));
        return;
      }
      showWholeSelection();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof DiagramError ? tx(err.message) : t("the diagram is not readable"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalOverlay isDismissable={!changed} isKeyboardDismissDisabled={changed} isOpen={isOpen} onOpenChange={onOpenChange} className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <Modal className="max-h-[85vh] w-full max-w-[560px] overflow-auto rounded-xl glass-thick p-4 text-[13px] text-fg">
        <Dialog aria-label={editId ? t("Edit diagram") : t("Create diagram")} className="flex flex-col gap-3 outline-none">
          <h2 className="text-[14px] font-semibold">{editId ? t("Edit diagram") : t("Create diagram")}</h2>
          <p className="text-fg-subtle">
            {t("Write or paste Mermaid text: flowcharts and UML class, sequence and state diagrams become layers of the document.")}
          </p>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("Examples")}>
            {EXAMPLES.map((ex) => (
              <button key={ex.label} type="button" className="h-7 rounded-md border border-line px-2.5 hover:bg-surface-3" onClick={() => { setSource(ex.source); setError(null); }}>
                {tx(ex.label)}
              </button>
            ))}
          </div>
          <textarea
            aria-label={t("Mermaid code")}
            autoFocus
            value={source}
            onChange={(e) => { setSource(e.target.value); setError(null); }}
            // Escape goes on, to close the dialog.
            onKeyDown={(e) => { if (e.key !== "Escape") e.stopPropagation(); }}
            placeholder={EXAMPLES[0].source}
            spellCheck={false}
            rows={12}
            className="w-full resize-y rounded-md border border-line bg-surface p-2 font-mono text-[12px] outline-none focus:border-accent"
          />
          {error && <p role="alert" className="text-danger">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="h-8 rounded-md px-3 hover:bg-surface-3" onClick={() => onOpenChange(false)}>{t("Cancel")}</button>
            <button type="button" disabled={busy || source.trim() === ""} className="h-8 rounded-md bg-accent px-3 text-accent-fg disabled:opacity-50" onClick={() => void create()}>
              {editId ? t("Update") : t("Create")}
            </button>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
