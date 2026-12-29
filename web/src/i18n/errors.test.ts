import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Code, ConnectError } from "@connectrpc/connect";
import { loadCatalog, useLanguage } from "@/i18n";
import { MessageError, shownError } from "@/i18n/errors";
import { en } from "@/i18n/locales/en";
import { uploadError } from "@/rpc/assets";
import { compile } from "@/store/findReplace";

const italian = async () => { await loadCatalog("it"); useLanguage.getState().set("it"); };
afterEach(() => useLanguage.getState().set("en"));

describe("shownError", () => {
  it("shows our refusals in the reader's language and keeps `message` in English", async () => {
    await italian();
    const e = uploadError(413);
    expect(e.message).toBe("the file is too large (the limit is 32 MB)");
    expect(shownError(e)).toBe("il file è troppo grande (il limite è 32 MB)");
    expect(shownError(uploadError(500))).toBe("il server ha risposto 500");
  });

  it("translates a plain sentence of the catalog, and leaves the server's and the browser's own alone", async () => {
    await italian();
    expect(shownError(new Error("image cannot be decoded"))).toBe("l'immagine non si può leggere");
    expect(shownError(new ConnectError("the name is too long!", Code.InvalidArgument))).toBe("the name is too long!");
    expect(shownError(undefined, "fallback")).toBe("fallback");
  });

  it("fills the values of the sentence", () => {
    expect(new MessageError("Unknown class {sign}", { sign: "[:x:]" }).message).toBe("Unknown class [:x:]");
  });

  it("a wrong search pattern is explained in the reader's language", async () => {
    await italian();
    const base = { matchCase: false, wholeWord: false, regex: false, grep: false };
    expect(compile({ ...base, query: "(", regex: true })).toHaveProperty("shown", "Questa espressione non è valida: controlla parentesi quadre, tonde e ripetizioni.");
    expect(compile({ ...base, query: "\\q", grep: true })).toHaveProperty("shown", "\\q non è supportato");
  });

  // Their fixed sentences reach a person through shownError or `tx`: one missing from the catalog would show in English.
  it.each(["src/tools/objectTools.ts", "src/tools/imageDrop.ts", "src/animation/audio/attach.ts", "src/rpc/assets.ts", "src/tokens/tokens.ts", "src/board/board.ts", "src/diagram/insert.ts"])("%s: every refusal is in the catalog", (file) => {
    const src = readFileSync(join(process.cwd(), file), "utf8");
    const said = [...src.matchAll(/(?:new \w*Error\(|\breturn )"([a-z][^"]* [^"]*)"/g)].map((m) => m[1]!);
    // Names of a mode an agent sends, never a choice of the dialog.
    const forAgents = ["mode must be", "a snippet needs", "nothing to group", "the node has no size"];
    expect(said.length + (src.match(/MessageError\(/g)?.length ?? 0) + (src.includes("is not responding") ? 1 : 0)).toBeGreaterThan(0);
    expect(said.filter((s) => !(s in en) && !forAgents.some((a) => s.startsWith(a)))).toEqual([]);
  });
});
