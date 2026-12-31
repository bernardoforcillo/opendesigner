# File formats (block 9)

Menu *Document*; every one is also an MCP tool (they run in the open editor, see mcp-editor.md).

| Format | Direction | MCP | What is carried |
|---|---|---|---|
| HTML | export | `export_html` | one file, every page as inline SVG: text stays selectable, images embedded, fonts **not** embedded |
| HTML (text) | export | `export_html` mode `text` | the stories as reflowable semantic HTML: headings, paragraphs, styles as CSS, a linked contents list, footnotes as `doc-footnote` notes, images inlined as data URIs; page geometry is not kept |
| PowerPoint (.pptx) | export | `export_pptx` | one slide per page; on a page without a size, one per screen (row by row) and a last one for what lies beside them: rectangles (rounded) and the backgrounds of frames, ellipses, vectors, stars, polygons and arcs (bezier), arrowheads, text boxes (font, size, weight, italic, colour, decorations of every run; alignment, lists, spacing), PNG/JPEG images, also as the fill of a shape (WebP, GIF and other types the browser can decode are re-encoded as PNG), solid and 2-stop linear gradients, strokes, opacity, rotation |
| InDesign IDML | export | `export_idml` | one spread per page (on a page without a size, one per screen, as in PowerPoint): rectangles and the backgrounds of frames, ovals, vectors, stars, polygons and arcs (bezier), text frames with their story (font, size, bold/italic, colour, decorations of every run; alignment, lists, spacing, paragraph styles by name), PNG/JPEG images embedded, RGB swatches |
| InDesign IDML | import | `import_idml` | pages with their sizes (facing spreads split into pages), rectangles/ovals/polygons/lines (as vectors), text frames with story text, solid fills and strokes (CMYK converted naively), group and item transforms |
| Word (.docx), RTF | place | `place_document` | one text frame: paragraphs, Heading 1–3 (outline levels, so the contents list them), bulleted and numbered lists as list styles, footnotes and endnotes as notes (`[^…]`, `[*…]`), images and tables of a .docx, bold and italic as character styles, tabs and line breaks |
| Excel (.xlsx) | place | `place_document` | the first sheet as a table (header row = first row); cached values, not formulas |
| CSV, TSV | place | `place_document` | a table (header row = first row); the separator (`,` `;` or tab) is found by itself; UTF-8, UTF-16 or the Windows encoding Excel saves |
| Tagged PDF | export option | `export_pdf` `tagged` | marked content and a structure tree: headings (outline-level styles), paragraphs, lists, tables (header rows, merged cells), figures with alt text (`meta alt`, else the layer name), language from the book metadata; other drawing is marked as an artifact |
| Accessible EPUB | export (both modes) | `export_epub` | reflowable: `doc-chapter`/`doc-toc`/`doc-noteref`/`doc-footnote` roles, landmarks, headings from outline styles, `alt` on every image (`meta alt`, else the layer name; a bare file name counts as no description); fixed layout: each page's text repeated as real headings and paragraphs in reading order behind the picture (the SVG is `aria-hidden`); accessibility metadata (`schema:accessMode`, `accessModeSufficient`, `accessibilityFeature`, `accessibilitySummary`) claiming only what is true |
| Booklet | export option | `export_pdf` `booklet` | saddle-stitch imposition: two pages per sheet side (N-1\|1, 2\|N-2, …), padded with blanks to a multiple of 4; `creep` (px, >= 0) moves the content of each sheet nested inside the previous one that much further toward the spine (the outermost sheet stays; the sum is `creep` times the sheet index) |

## How they were checked
- PPTX: read back with python-pptx (shapes, text, freeform, picture, slide size) and rendered with LibreOffice (turned frame with a child, star, arrow). **Not opened in PowerPoint.**
- IDML: round-trips through its own importer; an InDesign-style facing-pages spread with CMYK swatches and a group is imported with the right positions; all XML parts are well-formed. **Not opened in InDesign.**
- DOCX/XLSX: real files made by python-docx and openpyxl (deflated), stored as fixtures; RTF by a hand-written file.
- EPUB (both modes): validated with **epubcheck** (no errors or warnings). Conformance to EPUB Accessibility 1.1 is **not** claimed (the summary says so); hazards are `unknown`. The check also found that the fixed-layout package lacked `properties="svg"` on its pages, now fixed.
- Tagged PDF: the structure tree is read back with pdf.js. Files with headings, lists, tables, images and links pass veraPDF 1.28.2 on its PDF/UA-1 profile (a check done by hand, not in the tests); the file says it is PDF/UA only when every font is embedded and the checks of `pdfValidate.ts` find nothing. The reading order is top-to-bottom, left-to-right per page (object by object; a text paragraph by paragraph, with the images anchored in it). What a master page draws -- running heads, page numbers -- is an artifact, and a paragraph that runs on to another page is an element on each.

## Limits
- INDD (InDesign's binary format) cannot be opened: it is proprietary and undocumented.
- IDML export embeds PNG/JPEG images (base64 in the Image, stretched over the frame; as the fill of a shape, cropped or fitted, not repeated); IDML import still drops placed pictures. Both: no links, effects, master-page items, character styles, tables, gradients, tracking or OpenType; rotation of imported boxes is dropped (they come in upright).
- PPTX: effects, masks, auto layout and master pages are not carried; one slide size for the deck (the first page's).
- Word: a numbered list that a list style would count differently (it goes on after a nested item, starts from 5, reads 1.2) comes in with its numbers written in the text; the numbers of headings are not carried.
- Word: images are anchored in the text (`[@…]`), whether they were in line or floating; charts, drawn shapes, linked pictures and formats a browser cannot show (EMF, WMF, TIFF) are left out and counted. RTF: images are not read.
- Word: a table is anchored in the text as a table (merged cells, header row, bold words), cut between rows when it is taller than a page; one with images, notes, lists or a table in a cell comes in as lines, and so do the tables of an RTF. Comments, fonts and colours inside the file are not carried; the frame is sized by an estimate and may overflow (thread more frames).
- Booklet: pages of different sizes are placed side by side as they are; creep is a single distance per sheet that you work out from the paper's thickness (no paper-weight calculation) and applies to page content only, not to marks or bleed boxes; there is no gutter compensation.
- HTML: page by page as it looks; for reflowing text use the reflowable EPUB.
