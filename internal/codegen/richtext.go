package codegen

import (
	"strconv"
	"strings"
	"unicode/utf16"

	opendesignerv1 "github.com/bernardoforcillo/opendesigner/gen/opendesigner/v1"
	"google.golang.org/protobuf/proto"
)

// FORMATTED TEXT: the paragraph styles and the character runs of a text node, as one block per
// paragraph with its words in <span>s. What a style says is laid over the text's own style as in
// web/src/store/richText.ts; only what differs from the text around it is written.
//
// Not carried over (docs/rich-text.md): tab stops, drop caps, nested styles, rules, shading and
// borders, hyphenation, the baseline grid, horizontal scale of a run.

const (
	richScriptScale   = 0.58 // RICH_SCRIPT_SCALE
	richSuperRise     = 0.36
	richSubDrop       = 0.14
	defaultListIndent = 18 // DEFAULT_LIST_INDENT
	// textTag marks a child that is bare text between the spans of a paragraph.
	textTag = "#text"
)

// overlayText is `over`'s set fields on top of `base`: a zero value means "not set".
func overlayText(base, over *opendesignerv1.TextStyle) *opendesignerv1.TextStyle {
	out := &opendesignerv1.TextStyle{}
	if base != nil {
		out = proto.Clone(base).(*opendesignerv1.TextStyle)
	}
	if over == nil {
		return out
	}
	o := proto.Clone(over).(*opendesignerv1.TextStyle)
	if o.Align == opendesignerv1.TextAlign_TEXT_ALIGN_LEFT {
		o.Align = opendesignerv1.TextAlign_TEXT_ALIGN_UNSPECIFIED
	}
	if o.Color != nil {
		out.Color = nil // a message would be merged channel by channel
	}
	proto.Merge(out, o)
	return out
}

// flatTextStyle is a style with its `based_on` chain folded in, or nil when it does not exist. A loop
// stops at the loop.
func flatTextStyle(doc *opendesignerv1.Document, id string, kind opendesignerv1.TextStyleKind) *opendesignerv1.TextStyleDef {
	def := doc.GetTextStyles()[id]
	if def == nil || (def.GetKind() == opendesignerv1.TextStyleKind_TEXT_STYLE_KIND_CHARACTER) != (kind == opendesignerv1.TextStyleKind_TEXT_STYLE_KIND_CHARACTER) {
		return nil
	}
	var chain []*opendesignerv1.TextStyleDef
	seen := map[string]bool{}
	for d := def; d != nil && !seen[d.GetId()]; d = doc.GetTextStyles()[d.GetBasedOn()] {
		seen[d.GetId()] = true
		chain = append(chain, d)
	}
	out := &opendesignerv1.TextStyleDef{}
	for i := len(chain) - 1; i >= 0; i-- {
		style := overlayText(out.GetStyle(), chain[i].GetStyle())
		proto.Merge(out, chain[i])
		out.Style = style
	}
	return out
}

// richPara is one paragraph: its styles and the pieces its runs cut it into.
type richPara struct {
	def    *opendesignerv1.TextStyleDef // nil: no paragraph style
	style  *opendesignerv1.TextStyle
	pieces []richPiece
}

type richPiece struct {
	text  string
	style *opendesignerv1.TextStyle
}

// richParagraphs is the text's formatting, or nil when it has none that resolves.
func richParagraphs(doc *opendesignerv1.Document, t *opendesignerv1.TextNode) []richPara {
	base := t.GetStyle()
	type run struct {
		from, to int
		style    *opendesignerv1.TextStyle
	}
	units := utf16.Encode([]rune(t.GetContent()))
	var runs []run
	for _, r := range t.GetRuns() {
		if d := flatTextStyle(doc, r.GetStyleId(), opendesignerv1.TextStyleKind_TEXT_STYLE_KIND_CHARACTER); d != nil {
			if from, to := max(0, int(r.GetStart())), min(len(units), int(r.GetEnd())); from < to {
				runs = append(runs, run{from, to, d.GetStyle()})
			}
		}
	}
	any := len(runs) > 0 || base.GetScript() != opendesignerv1.TextScript_TEXT_SCRIPT_UNSPECIFIED
	var out []richPara
	add := func(from, to int) {
		p := richPara{style: base}
		if i := len(out); i < len(t.GetParagraphStyles()) {
			p.def = flatTextStyle(doc, t.GetParagraphStyles()[i], opendesignerv1.TextStyleKind_TEXT_STYLE_KIND_PARAGRAPH)
		}
		if p.def != nil {
			any = true
			p.style = overlayText(base, p.def.GetStyle())
		}
		piece := func(a, b int, over *opendesignerv1.TextStyle) {
			if a < b {
				st := p.style
				if over != nil {
					st = overlayText(st, over)
				}
				p.pieces = append(p.pieces, richPiece{string(utf16.Decode(units[a:b])), st})
			}
		}
		at := from
		for _, r := range runs {
			a, b := max(r.from, at), min(r.to, to)
			if a >= b {
				continue
			}
			piece(at, a, nil)
			piece(a, b, r.style)
			at = b
		}
		piece(at, to, nil)
		out = append(out, p)
	}
	start := 0
	for i := 0; i < len(units); i++ {
		if units[i] != '\n' && units[i] != '\r' {
			continue
		}
		add(start, i)
		if units[i] == '\r' && i+1 < len(units) && units[i+1] == '\n' {
			i++
		}
		start = i + 1
	}
	add(start, len(units))
	if !any {
		return nil
	}
	return out
}

func fontSizeOf(st *opendesignerv1.TextStyle) float64 {
	if s := st.GetFontSize(); s > 0 {
		return s
	}
	return defaultFontSize
}

func weightOf(st *opendesignerv1.TextStyle) string {
	if w := st.GetFontWeight(); w != "" {
		return w
	}
	return defaultFontWeight
}

func leadingOf(st *opendesignerv1.TextStyle) float64 {
	if l := st.GetLineHeight(); l > 0 {
		return l
	}
	return defaultLineHeight
}

func decorationOf(st *opendesignerv1.TextStyle) string {
	var parts []string
	if st.GetUnderline() {
		parts = append(parts, "underline")
	}
	if st.GetStrikethrough() {
		parts = append(parts, "line-through")
	}
	return strings.Join(parts, " ")
}

func headingTag(level uint32) string { return "h" + strconv.Itoa(int(min(level, 6))) }

// wholeTextLevel is the heading level of the text style given to the whole text, 0 for body text.
func (b *builder) wholeTextLevel(n *opendesignerv1.Node) uint32 {
	return flatTextStyle(b.doc, n.GetTextStyleId(), opendesignerv1.TextStyleKind_TEXT_STYLE_KIND_PARAGRAPH).GetOutlineLevel()
}

// lineExtras: the declarations of the fields every text takes, formatted or not.
func lineExtras(el *Element, st *opendesignerv1.TextStyle) {
	if ls := st.GetLetterSpacing(); ls != 0 {
		el.addStyle("letter-spacing", px(ls))
	}
	if d := decorationOf(st); d != "" {
		el.addStyle("text-decoration", d)
	}
	if st.GetNoKerning() {
		el.addStyle("font-kerning", "none")
	}
	if st.GetSmallCaps() {
		el.addStyle("font-variant-caps", "small-caps")
	}
}

// styleDiff adds to el what `st` draws differently from `around`, the style it sits in. Lines under and
// through a text cross everything inside it, so they are only ever added.
func styleDiff(el *Element, around, st *opendesignerv1.TextStyle) {
	if a, b := fontFamilyCSS(around.GetFontFamily()), fontFamilyCSS(st.GetFontFamily()); a != b {
		el.addStyle("font-family", b)
	}
	if a, b := fontSizeOf(around), fontSizeOf(st); a != b {
		el.addStyle("font-size", px(b*scriptScale(st)))
	}
	if a, b := weightOf(around), weightOf(st); a != b {
		el.addStyle("font-weight", b)
	}
	if st.GetItalic() && !around.GetItalic() {
		el.addStyle("font-style", "italic")
	}
	if a, b := leadingOf(around), leadingOf(st); a != b {
		el.addStyle("line-height", num(b))
	}
	if a, b := around.GetLetterSpacing(), st.GetLetterSpacing(); a != b {
		el.addStyle("letter-spacing", px(b))
	}
	if d := decorationOf(st); d != "" && d != decorationOf(around) {
		el.addStyle("text-decoration", d)
	}
	if st.GetNoKerning() && !around.GetNoKerning() {
		el.addStyle("font-kerning", "none")
	}
	if st.GetSmallCaps() && !around.GetSmallCaps() {
		el.addStyle("font-variant-caps", "small-caps")
	}
	if c := st.GetColor(); c != nil && !proto.Equal(c, around.GetColor()) {
		el.addStyle("color", colorCSS(c, 1))
	}
	if st.GetTextCase() != around.GetTextCase() || (st.GetFontFeatures() != around.GetFontFeatures()) {
		only := &opendesignerv1.TextStyle{}
		if st.GetTextCase() != around.GetTextCase() {
			only.TextCase = st.GetTextCase()
		}
		if st.GetFontFeatures() != around.GetFontFeatures() {
			only.FontFeatures = st.GetFontFeatures()
		}
		textExtras(el, only, fontSizeOf(st), leadingOf(st), 0, false, false)
	}
}

// scriptSpan sets a super/subscript: smaller, moved off the baseline, and not pushing its line apart.
// A style says it in one of two fields, each with the measures the canvas gives it.
func scriptSpan(el *Element, st *opendesignerv1.TextStyle) {
	size := fontSizeOf(st)
	script, scale, rise, drop := st.GetScript(), richScriptScale, richSuperRise, richSubDrop
	if script == opendesignerv1.TextScript_TEXT_SCRIPT_UNSPECIFIED {
		script, scale, rise, drop = st.GetTextScript(), textScriptScale, textSuperRise, textSubDrop
	}
	shift := -size * drop
	switch script {
	case opendesignerv1.TextScript_TEXT_SCRIPT_UNSPECIFIED:
		return
	case opendesignerv1.TextScript_TEXT_SCRIPT_SUPER:
		shift = size * rise
	}
	el.delStyle("font-size")
	el.delStyle("line-height")
	el.addStyle("font-size", px(size*scale))
	el.addStyle("vertical-align", px(shift))
	el.addStyle("line-height", "0")
}

// pieceElement is a piece of a paragraph: bare text when it looks like the text around it.
func pieceElement(around *opendesignerv1.TextStyle, p richPiece) *Element {
	el := &Element{Tag: "span", Text: p.text, HasText: true}
	if p.style.GetTextCase() == opendesignerv1.TextCase_TEXT_CASE_TITLE {
		el.Text = strings.ToLower(el.Text)
	}
	styleDiff(el, around, p.style)
	if p.style.GetScript() != opendesignerv1.TextScript_TEXT_SCRIPT_UNSPECIFIED || p.style.GetTextScript() != around.GetTextScript() {
		scriptSpan(el, p.style)
	}
	if len(el.Style) == 0 {
		el.Tag = textTag
	}
	return el
}

func hasScript(paras []richPara) bool {
	for _, p := range paras {
		for _, pc := range p.pieces {
			if pc.style.GetScript() != opendesignerv1.TextScript_TEXT_SCRIPT_UNSPECIFIED || pc.style.GetTextScript() != opendesignerv1.TextScript_TEXT_SCRIPT_UNSPECIFIED {
				return true
			}
		}
	}
	return false
}

// richText writes the paragraphs as the children of el. The plain text stays on el for the targets
// that draw a text as one piece. `level` is the heading level of the paragraphs with no style of their own.
func richText(el *Element, base *opendesignerv1.TextStyle, paras []richPara, level uint32) {
	el.Rich = true
	// The paragraphs are separate blocks: the source whitespace between them is not text.
	space := el.style("white-space")
	el.delStyle("white-space")
	el.addStyle("white-space", "normal")
	// A line under or through a text is drawn where its block says, so it would miss a superscript or a
	// subscript: with one in the text, the lines sit on the pieces.
	onPieces := hasScript(paras)
	if d := el.style("text-decoration"); onPieces && d != "" {
		el.NativeText = append(el.NativeText, Prop{"text-decoration", d})
		el.delStyle("text-decoration")
	}
	counter, counting, items := 0, "", 0
	for _, p := range paras {
		if len(p.pieces) > 0 {
			items++
		}
	}
	for i, p := range paras {
		d := &Element{Tag: "div", Inline: true}
		d.addStyle("white-space", space)
		if space != "pre" {
			d.addStyle("overflow-wrap", "break-word")
		}
		styleDiff(d, base, p.style)
		around := p.style
		if onPieces {
			d.delStyle("text-decoration")
			around = proto.Clone(p.style).(*opendesignerv1.TextStyle)
			around.Underline, around.Strikethrough = false, false
		}
		l := level
		if p.def != nil {
			l = p.def.GetOutlineLevel()
		}
		if l > 0 && len(p.pieces) > 0 {
			// A heading of the document is one in the code; the browser's own look for it is undone.
			d.Tag = headingTag(l)
			d.addStyle("margin", "0")
			if d.style("font-size") == "" {
				d.addStyle("font-size", px(fontSizeOf(p.style)*scriptScale(p.style)))
			}
			if d.style("font-weight") == "" {
				d.addStyle("font-weight", weightOf(p.style))
			}
		}
		if a := p.style.GetAlign(); a != base.GetAlign() {
			switch a {
			case opendesignerv1.TextAlign_TEXT_ALIGN_CENTER:
				d.addStyle("text-align", "center")
			case opendesignerv1.TextAlign_TEXT_ALIGN_RIGHT:
				d.addStyle("text-align", "right")
			case opendesignerv1.TextAlign_TEXT_ALIGN_JUSTIFY:
				d.addStyle("text-align", "justify")
			}
		} else if a == opendesignerv1.TextAlign_TEXT_ALIGN_JUSTIFY {
			d.addStyle("text-align", "justify")
		}
		size := fontSizeOf(p.style)
		if len(p.pieces) == 0 {
			d.addStyle("min-height", px(size*leadingOf(p.style)))
		}

		marker := ""
		if p.def.GetListKind() == opendesignerv1.ListKind_LIST_KIND_NUMBERED {
			id := p.def.GetId()
			if counting != id {
				counter = 0
			}
			counter, counting = counter+1, id
			if marker = p.def.GetListMarker(); marker == "" {
				marker = "#."
			}
			marker = strings.Replace(marker, "#", listNumber(counter, p.def.GetListNumberStyle()), 1)
		} else {
			counting = ""
			if p.def.GetListKind() == opendesignerv1.ListKind_LIST_KIND_BULLET {
				if marker = p.def.GetListMarker(); marker == "" {
					marker = "•"
				}
			}
		}
		left, first := p.def.GetIndentLeft(), p.def.GetIndentFirst()
		if marker != "" {
			// The marker sits in the indent, the text starts after it on every line.
			gap := p.def.GetListIndent()
			if gap <= 0 {
				gap = defaultListIndent
			}
			left, first = left+gap, -gap
			m := &Element{Tag: "span", Text: marker, HasText: true}
			m.addStyle("display", "inline-block")
			m.addStyle("min-width", px(gap))
			m.addStyle("text-indent", "0")
			d.Children = append(d.Children, m)
		} else if k := p.style.GetListKind(); k != opendesignerv1.ListKind_LIST_KIND_UNSPECIFIED && len(p.pieces) > 0 {
			listItem(d, k, listColumn(k, items)*size)
		}
		if left != 0 {
			d.addStyle("padding-left", px(left))
		}
		if first != 0 {
			d.addStyle("text-indent", px(first))
		}
		// Padding and not margin: the canvas adds the two spaces up, margins would collapse.
		if s := p.def.GetSpaceBefore(); s > 0 && i > 0 {
			d.addStyle("padding-top", px(s))
		}
		if s := p.def.GetSpaceAfter(); s > 0 && i < len(paras)-1 {
			d.addStyle("padding-bottom", px(s))
		}
		for _, pc := range p.pieces {
			d.Children = append(d.Children, pieceElement(around, pc))
		}
		el.Children = append(el.Children, d)
	}
}

// listNumber is the n-th number of a list: "" (1, 2, 3), "i", "I", "a" or "A", as formatPageNumber in
// web/src/store/pageNumbers.ts.
func listNumber(n int, style string) string {
	out := ""
	switch style {
	case "i", "I":
		rest := n
		for _, r := range []struct {
			v int
			s string
		}{{1000, "m"}, {900, "cm"}, {500, "d"}, {400, "cd"}, {100, "c"}, {90, "xc"}, {50, "l"}, {40, "xl"}, {10, "x"}, {9, "ix"}, {5, "v"}, {4, "iv"}, {1, "i"}} {
			for rest >= r.v {
				out += r.s
				rest -= r.v
			}
		}
	case "a", "A":
		for rest := n; rest > 0; rest /= 26 {
			rest--
			out = string(rune('a'+rest%26)) + out
		}
	default:
		return strconv.Itoa(n)
	}
	if style == "I" || style == "A" {
		return strings.ToUpper(out)
	}
	return out
}
