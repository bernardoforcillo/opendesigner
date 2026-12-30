import { useState } from "react";
import { setMetaOp, submit } from "@/flow/commands";
import { useT } from "@/i18n";
import { useScene } from "@/store/store";
import { META_ALT, META_LINK, webAddress } from "@/store/webLink";
import { Section, cls } from "@/ui/ds";
import { CommitField } from "@/ui/fields/CommitField";

// The panel is long and this is near its end: what it answers must not appear below its edge.
const intoView = (el: HTMLElement | null) => el?.scrollIntoView?.({ block: "nearest" });

// Where a layer leads and, for a picture, what it shows. Both could only be written by an agent, though the PDF, the
// EPUB and the generated code read them. Closed until it holds something: most layers have neither.
export function LinkControls() {
  const { t } = useT();
  const node = useScene((s) => (s.scene && s.selection.length === 1 ? s.scene.nodes.at(s.selection[0]!) : undefined));
  const [refused, setRefused] = useState<{ id: string; typed: string } | null>(null);
  // A group has no box of its own to click on, and what belongs to a master is written on the master.
  if (!node || node.kind === "group" || node.fromMaster) return null;
  const image = node.kind === "image";
  const link = node.meta?.[META_LINK] ?? "", alt = node.meta?.[META_ALT] ?? "";
  const write = (key: string, value: string) => {
    const op = setMetaOp(node, key, value);
    if (op) submit([op]);
  };
  const bad = refused?.id === node.id;
  return (
    <Section title={image ? "Description and web link" : "Web link"} defaultOpen={link !== "" || alt !== ""}>
      <div className="flex flex-col gap-2" key={node.id}>
        {image && (
          <div className="flex flex-col gap-1">
            <span aria-hidden="true" className={cls.label}>{t("Alternative text")}</span>
            <CommitField label={t("Alternative text")} multiline className="font-sans" value={alt} onCommit={(v) => write(META_ALT, v.trim())}
              placeholder={t("What the picture shows, for who cannot see it")} />
          </div>
        )}
        <div className="flex flex-col gap-1">
          <span aria-hidden="true" className={cls.label}>{t("Web address")}</span>
          <CommitField label={t("Web address")} value={link} placeholder="https://"
            onCommit={(v) => {
              const url = webAddress(v);
              setRefused(url === null ? { id: node.id, typed: v } : null);
              if (url !== null) write(META_LINK, url);
            }} />
          {bad && <p ref={intoView} role="alert" className="text-[12px] text-danger">{t("Not an address: use a site, an e-mail or a phone number.")}</p>}
        </div>
      </div>
    </Section>
  );
}
