import { expect, it } from "vitest";
import { de } from "@/i18n/locales/de";
import { es } from "@/i18n/locales/es";
import type { Message } from "@/i18n/core";

const texts = (m: Record<string, Message>): string[] => Object.values(m).flatMap((v) => (typeof v === "string" ? [v] : Object.values(v)));
const found = (m: Record<string, Message>, words: RegExp) => texts(m).filter((v) => words.test(v));

// One catalog spoke to the reader in two ways, a sentence apart (docs/localization.md says which one it uses).
it("German is formal: Sie", () => {
  expect(found(de, /\b(du|dich|dir|deine?[nmrs]?)\b|(^|[.:] )(Wähle|Lege|Ziehe|Zeichne|Verwende|Verbinde|Versuche?|Füge|Gehe|Lade|Prüfe)\b/i)).toEqual([]);
});

it("Spanish is informal: tú", () => {
  expect(found(es, /\b(usted|seleccione|escriba|dibuje|coloque|instale|elija|haga|añada|pegue)\b/i)).toEqual([]);
});
