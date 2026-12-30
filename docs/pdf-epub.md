# PDF import, PDF and EPUB export of the whole document

All three commands live in the **document menu** and work on the pages of the open document.

## Import PDF…

Every page of the PDF becomes a **page** of the document, sized in PDF points (1/72 in). The page is read with [pdf.js](https://mozilla.github.io/pdf.js/) (loaded only when the command runs), described as SVG (`web/src/pdf/pdfToSvg.ts`) and handed to the normal SVG importer, so what comes across is **native, editable nodes**:

| In the PDF | In the document |
|---|---|
| filled / stroked paths | rect nodes (axis-aligned rectangles) and vector nodes, with fill rule, colour, opacity, line width, caps, joins, miter limit and dashes |
| text | text nodes with position, size, bold / italic, colour and font; lines of one paragraph become **one multi-line node** (see Typography below) |
| embedded images | image nodes (uploaded as assets) |
| the paper | a white `page-background` rect |

### Typography

- **Blocks.** Consecutive lines with the same font, size and colour, a steady line step and a shared left, right or centre edge are joined into one text node with a row per line. The line height comes from the step between rows and the alignment from the shared edge. Rows are the PDF's own line breaks (hard breaks), so the block does not reflow when resized.
- **Embedded fonts.** The fonts inside the PDF are extracted with pdf.js and added to the document as fonts (`SetFont`; family, weight and italic come from the PDF font name, e.g. `ABCDEF+DejaVuSans-Bold` -> DejaVu Sans, 700), so the text is drawn with its real typeface. They are **subsets**: they only contain the characters the PDF uses, so text typed with them later may show missing glyphs. A font is registered only if its Unicode character map covers every character the PDF draws with it; otherwise (symbolic or remapped subsets, Type 3 fonts, non-sfnt data) the text keeps the font's name and falls back to a system font, and the notice lists those fonts. A family already in the document with the same weight and style is left alone. Check the font's licence before reusing it: the file comes from whoever made the PDF.
- **Text styles.** Texts that look alike (family, size, weight, italic, line height, alignment) and appear at least twice share one **text style** (`SetTextStyleDef`, named like `DejaVu Sans 12 Bold`); editing the style restyles all of them. A text that is unique gets no style.
- Not carried over: letter spacing, horizontal scaling, text rendering modes, vertical text.

Not carried over, and said in the notice: clipping, gradients and patterns (the previous solid colour is kept), soft masks. Text colour is matched to its text run by order and falls back to black if the counts disagree; stacking between text and shapes follows the PDF. A page the SVG importer refuses (too many shapes) is imported as a picture, and the notice says how many.

**Import PDF as pictures…** keeps the old behaviour: each page is rasterised (long side up to 2000 px) into one image node, a faithful picture to annotate or trace over.

Both are one gesture (one undo removes every imported page); at most 200 pages per import. A password-protected or broken file is reported and leaves the document untouched.

## Export all pages as PDF

A real PDF written by the editor itself (`web/src/pdf/write/*`), one PDF page per non-empty page of the document, vector, with the document's fonts embedded, the original bytes of its JPEG and PNG images, gradients, opacity, blend modes, masks and CMYK / spot colours. Text stays text (searchable and selectable). The options for print, preflight, package, reflowable EPUB and data merge are in [output.md](output.md). The single-page export in the properties panel (**Download PDF**) uses the same writer for the selection or the page on screen.

## Export all pages as EPUB

Downloads `<name>.epub` (EPUB 3, **fixed layout**; the reflowable export is in [output.md](output.md)): one XHTML spine item per non-empty page containing that page's SVG, a navigation document listing the page names, and the document id as identifier. Fixed layout keeps the geometry of the design instead of reflowing it as text. Images are embedded in the SVG, as in the SVG export. The uploaded fonts the pages use, and the weights of Inter they use, are in `fonts/` (`web/src/export/webFonts.ts`); a font that is not uploaded is only named. The container is a store-only zip written by `web/src/export/zip.ts`, no extra dependency.

Empty pages are skipped; if every page is empty nothing is exported and a notice says so.

### Effects in the PDF

`web/src/pdf/write/pdfEffects.ts` turns blur into a small RGBA bitmap (coverage rendered on a grid, three box-blur passes, tinted), because a PDF has no blur: **drop shadow blur**, **inner shadow** (clipped to the shape) and **layer blur** of flat fills. A plain rectangle, frame or ellipse has a closed form; any other outline, with its border and arrowheads, is filled on the grid by `web/src/pdf/write/pdfPicture.ts`. **Gradient transparency stops** become a luminosity soft mask built from the stops' alpha, so a fade-to-transparent gradient stays a true shading. Not carried: these effects on text, images and dashed borders, and the layer blur of a gradient or an image (the hard offset copy or the sharp shape remains and the preflight lists the node as flattened), background and progressive blur. **Transparency flattening** for PDF/X-1a and X-3 (`flatten` in `renderPage`, set by `buildPdf`): the file holds no ExtGState alpha, soft mask, alpha channel or page group. Node opacity, paint alpha and gradient stop alpha are baked into opaque colours over white paper (RGB mixed toward white, CMYK and spot tints scaled down), alpha-channel bitmaps (PNG, mesh) are composited on white (node opacity is folded into a mesh or alpha-bitmap fill first, and a mesh's alpha never counts as transparency in the report), blurs fall back to the hard stand-in and blend modes are dropped. Those two, and opaque JPEG/PNG images or image fills with an opacity below 1 (drawn at full strength), are listed in `report.flattened`; `report.transparencyFlattened` says something was baked. The flattening is against white, not against what lies underneath, so a translucent shape over a colour looks lighter than on screen. X-4 keeps live transparency.

Code: `web/src/pdf/importPdf.ts`, `web/src/pdf/pdfToSvg.ts`, `web/src/pdf/sfnt.ts`, `web/src/export/epub.ts`, `web/src/export/zip.ts`, `web/src/pdf/write/*`, `web/src/export/printPdf.ts`, `runDocumentExport` in `web/src/export/exportScene.ts`.
