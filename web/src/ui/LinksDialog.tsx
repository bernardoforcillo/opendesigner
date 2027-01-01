import { useT } from "@/i18n";
import { ListDialog } from "@/shared/components/molecules/ListDialog";
import { showWholeSelection } from "@/canvas/zoomCommands";
import { useScene } from "@/store/store";
import { imageLinks, pickImageFile, ppiStatus, relinkImage } from "@/tools/imageLinks";
import { Button } from "@/ui/ds";

// LINKS (document menu): every image of the document with the file it came from, its size, its effective
// resolution at the size it is placed, and a way to open it (select it on its page) or relink it to another file.
// A browser cannot watch a file on disk, so "update a link" is relinking to the new version. See docs/graphics-colour.md.

export function LinksDialog({ isOpen, onOpenChange }: { isOpen: boolean; onOpenChange: (open: boolean) => void }) {
  const { t, tn } = useT();
  const scene = useScene((s) => s.scene);
  const selection = useScene((s) => s.selection);
  if (!scene || !isOpen) return null;
  const links = isOpen ? imageLinks(scene) : [];
  const low = links.filter((l) => ppiStatus(l.ppi) === "low").length;
  const pageName = (id: string) => scene.pages.find((p) => p.id === id)?.name || t("Page");
  // In view beside this window, which stays open to go through the list.
  const show = (l: (typeof links)[number], panel: Element | null) => {
    const st = useScene.getState();
    if (l.pageId) st.setCurrentPage(l.pageId);
    st.setSelection([l.id]);
    showWholeSelection(panel);
  };
  return (
    <ListDialog side title={t("Links")} width={440} isOpen={isOpen} onOpenChange={onOpenChange}>
      {links.length === 0 && <p className="text-fg-subtle">{t("No images in this document.")}</p>}
      {low > 0 && <p role="status" className="text-danger">{tn("{n} images are under 150 ppi at the size placed.", low)}</p>}
      <ul aria-label={t("Images")} className="flex flex-col gap-1">
        {links.map((l) => (
          <li key={l.id} className={`grid grid-cols-[1fr_auto] items-center gap-2 rounded-md border p-1.5 ${selection.includes(l.id) ? "border-accent bg-accent-soft" : "border-line"}`}>
            <button type="button" className="min-w-0 text-left" aria-current={selection.includes(l.id) || undefined} aria-label={t("Show {name}", { name: l.name })}
              onClick={(e) => show(l, e.currentTarget.closest("[role=dialog]"))}>
              <span className="block truncate">{l.originalName || l.name}</span>
              <span className={"block text-[12px] " + (ppiStatus(l.ppi) === "low" ? "text-danger" : "text-fg-subtle")}>
                {pageName(l.pageId)} · {l.pixelWidth > 0 ? `${l.pixelWidth} × ${l.pixelHeight} px` : t("size unknown")}{l.ppi !== null ? ` · ${Math.round(l.ppi)} ppi` : ""}
              </span>
            </button>
            <Button onPress={() => { void pickImageFile().then((f) => { if (f) void relinkImage(l.id, f); }); }}>{t("Relink…")}</Button>
          </li>
        ))}
      </ul>
    </ListDialog>
  );
}
