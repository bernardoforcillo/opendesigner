import { afterEach, expect, it, vi } from "vitest";
import { MessageError } from "@/i18n/errors";
import { openZip, readZipText, ZipError } from "@/export/zipRead";
import { zipStore } from "@/export/zip";
import { parseDocx, parseXlsx } from "@/tools/placeDocument";

afterEach(() => { vi.restoreAllMocks(); });

const file = () => zipStore([{ name: "word/document.xml", data: new TextEncoder().encode("<w:document/>".repeat(20)) }]);

it("reads what it holds, and knows what is no zip at all", async () => {
  expect(await readZipText(openZip(file()), "word/document.xml")).toContain("<w:document/>");
  expect(() => openZip(new TextEncoder().encode("just some words, longer than a zip's own end"))).toThrow(ZipError);
});

it("a file cut short is called damaged, not another kind of file", async () => {
  const half = file().slice(0, 120);
  expect(() => openZip(half)).toThrow(MessageError);
  await expect(parseDocx(half)).rejects.toThrow(/the file is damaged/);
});

it("a locked or old Office file is told from a damaged one", async () => {
  const ole = new Uint8Array(600);
  ole.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  await expect(parseDocx(ole)).rejects.toThrow(/protected by a password or in an old Office format/);
  await expect(parseXlsx(ole)).rejects.toThrow(/protected by a password/);
});

it("so is one whose content does not unpack", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const bytes = file();
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  v.setUint16(v.getUint32(end + 16, true) + 10, 8, true); // says "deflate" over bytes that are not
  await expect(parseDocx(bytes)).rejects.toThrow(/the file is damaged/);
});

it("a picture that does not unpack is left out, and the text comes in", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const text = (x: string) => new TextEncoder().encode(x);
  const bytes = zipStore([
    { name: "word/document.xml", data: text('<w:document xmlns:w="w" xmlns:r="r" xmlns:a="a"><w:body><w:p><w:r><w:t>Ada</w:t></w:r><w:r><w:drawing><a:extent cx="127000" cy="127000"/><a:blip r:embed="i1"/></w:drawing></w:r></w:p></w:body></w:document>') },
    { name: "word/_rels/document.xml.rels", data: text('<Relationships xmlns="p"><Relationship Id="i1" Type="x/image" Target="media/a.png"/></Relationships>') },
    { name: "word/media/a.png", data: text("not packed") },
  ]);
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = v.getUint32(bytes.length - 22 + 16, true);
  for (let i = 0; i < 2; i++) p += 46 + v.getUint16(p + 28, true) + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  v.setUint16(p + 10, 8, true);
  let missed = 0;
  const read = await parseDocx(bytes, () => missed++);
  expect(JSON.stringify(read)).toContain("Ada");
  expect(missed).toBe(1);
});
