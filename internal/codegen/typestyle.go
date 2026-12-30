package codegen

import (
	"math"
	"strconv"
	"strings"

	opendesignerv1 "github.com/bernardoforcillo/opendesigner/gen/opendesigner/v1"
	"github.com/bernardoforcillo/opendesigner/internal/core"
)

// The type extras of a text node (case, super/subscript, lists, indent, OpenType
// features, vertical alignment, inset) as CSS. The constants repeat
// web/src/renderer/text.ts so the export sits where the canvas draws.
const (
	textScriptScale = 0.65 // SCRIPT_SCALE
	textSuperRise   = 0.33
	textSubDrop     = 0.12
	listGapEm       = 0.4 // LIST_GAP_EM
	listMinMarkerEm = 0.9 // LIST_MIN_MARKER_EM
)

// scriptScale is the glyph scale of a super/subscript (1 for none).
func scriptScale(st *opendesignerv1.TextStyle) float64 {
	if st.GetTextScript() != opendesignerv1.TextScript_TEXT_SCRIPT_UNSPECIFIED {
		return textScriptScale
	}
	return 1
}

// stretchOf is how wide the glyphs are drawn, as a factor. A style says it in two fields, and both count
// (renderer/text.ts::stretchOf).
func stretchOf(st *opendesignerv1.TextStyle) float64 {
	k := horizontalOf(st)
	if sc := st.GetTextScale(); sc > 0 && sc <= 1000 {
		k *= sc / 100
	}
	return k
}

// horizontalOf is the horizontal_scale of a style, 1 when it has none.
func horizontalOf(st *opendesignerv1.TextStyle) float64 {
	if h := st.GetHorizontalScale(); h >= 0.1 && h <= 10 {
		return h
	}
	return 1
}

// verticalText writes a text in columns from the right edge to the left, its characters upright one under
// another, breaking where the box ends (renderer/textIntl.ts::layoutVertical). Lists, scripts, the width of the
// letters and the space between them have no part in it there, nor here.
//
// DECLARED DIFFERENCE: a character takes as much of the column as its font says. That is the font size, as on the
// canvas, for the scripts written this way; a Latin letter takes a little more.
func verticalText(el *Element, st *opendesignerv1.TextStyle, size, lh, height float64) {
	textExtras(el, &opendesignerv1.TextStyle{TextCase: st.GetTextCase(), FontFeatures: st.GetFontFeatures()}, size, lh, 0, false, false)
	for _, name := range []string{"letter-spacing", "font-size", "white-space", "height"} {
		el.delStyle(name)
	}
	el.addStyle("font-size", px(size))
	el.addStyle("writing-mode", "vertical-rl")
	el.addStyle("text-orientation", "upright")
	if height > 0 {
		el.addStyle("height", px(height))
		el.addStyle("white-space", "pre-wrap")
		el.addStyle("word-break", "break-all")
	} else {
		el.addStyle("white-space", "pre")
	}
	if inset := st.GetInset(); inset > 0 {
		el.addStyle("box-sizing", "border-box")
		el.addStyle("padding", px(inset))
	}
}

// textExtras adds the declarations for the style's type extras to a text element.
// `size` is the unscaled font size and `lh` the line-height multiplier (both resolved);
// `listable` is false when the text is bound to a component property (its content
// cannot be split into paragraph elements).
func textExtras(el *Element, st *opendesignerv1.TextStyle, size, lh float64, height float64, listable, rotated bool) {
	switch st.GetTextCase() {
	case opendesignerv1.TextCase_TEXT_CASE_UPPER:
		el.addStyle("text-transform", "uppercase")
	case opendesignerv1.TextCase_TEXT_CASE_LOWER:
		el.addStyle("text-transform", "lowercase")
	case opendesignerv1.TextCase_TEXT_CASE_TITLE:
		// `capitalize` leaves the rest of each word alone, the canvas lowercases it.
		el.Text = strings.ToLower(el.Text)
		el.addStyle("text-transform", "capitalize")
	case opendesignerv1.TextCase_TEXT_CASE_SMALL_CAPS:
		el.addStyle("font-variant-caps", "small-caps")
	}
	if f := st.GetFontFeatures(); f != "" && core.ValidFontFeatures(f) {
		el.addStyle("font-feature-settings", f)
	}

	// A script text is drawn smaller (font-size is already scaled by the caller) and
	// shifted from the baseline: the padding stands in for the shift.
	if sc := scriptScale(st); sc != 1 {
		asc := (size*lh-size)/2 + 0.8*size
		shift := size * textSubDrop
		if st.GetTextScript() == opendesignerv1.TextScript_TEXT_SCRIPT_SUPER {
			shift = -size * textSuperRise
		}
		if pad := asc + shift - sc*asc; pad > 0.5 {
			el.addStyle("padding-top", px(pad))
		}
	}

	// Horizontal scale: scaleX about the edge the text hangs from, with the width divided so the box
	// keeps its size. A rotated text keeps the rotation transform alone (declared approximation).
	if k := stretchOf(st); k != 1 && !rotated {
		origin := "left top"
		switch st.GetAlign() {
		case opendesignerv1.TextAlign_TEXT_ALIGN_CENTER:
			origin = "center top"
		case opendesignerv1.TextAlign_TEXT_ALIGN_RIGHT:
			origin = "right top"
		}
		el.addStyle("transform", "scaleX("+num(k)+")")
		el.addStyle("transform-origin", origin)
		// The space between the letters is stretched with them, and the canvas adds it after horizontal_scale.
		if ls, h := st.GetLetterSpacing(), horizontalOf(st); ls != 0 && h != 1 {
			el.NativeText = append(el.NativeText, Prop{"letter-spacing", px(ls)})
			el.delStyle("letter-spacing")
			el.addStyle("letter-spacing", px(ls/h))
		}
		if w := el.style("width"); strings.HasSuffix(w, "px") {
			if v, err := strconv.ParseFloat(strings.TrimSuffix(w, "px"), 64); err == nil {
				el.delStyle("width")
				el.addStyle("width", px(v/k))
			}
		}
	}

	inset, indent := st.GetInset(), st.GetIndent()
	if inset > 0 || indent > 0 {
		el.addStyle("box-sizing", "border-box")
		if inset > 0 {
			el.addStyle("padding", px(inset))
		}
		if indent > 0 {
			el.addStyle("padding-left", px(inset+indent))
		}
	}
	if va := st.GetVerticalAlign(); va != opendesignerv1.TextVAlign_TEXT_V_ALIGN_UNSPECIFIED && height > 0 {
		el.addStyle("display", "flex")
		el.addStyle("flex-direction", "column")
		if va == opendesignerv1.TextVAlign_TEXT_V_ALIGN_MIDDLE {
			el.addStyle("justify-content", "center")
		} else {
			el.addStyle("justify-content", "flex-end")
		}
		el.addStyle("height", px(height))
		el.addStyle("box-sizing", "border-box")
	}

	if st.GetListKind() != opendesignerv1.ListKind_LIST_KIND_UNSPECIFIED && listable && el.Text != "" {
		listParagraphs(el, st, size, lh)
	}
}

// listColumn is the width of the marker column of a list of `items`, in em.
func listColumn(k opendesignerv1.ListKind, items int) float64 {
	col := listMinMarkerEm
	if k == opendesignerv1.ListKind_LIST_KIND_NUMBERED {
		col = math.Max(col, float64(len(strconv.Itoa(items)))*0.6+0.35)
	}
	return col + listGapEm
}

// listItem makes a paragraph an item whose marker hangs in a column of `indent` px.
func listItem(el *Element, k opendesignerv1.ListKind, indent float64) {
	el.addStyle("display", "list-item")
	if k == opendesignerv1.ListKind_LIST_KIND_NUMBERED {
		el.addStyle("list-style-type", "decimal")
	} else {
		el.addStyle("list-style-type", "disc")
	}
	el.addStyle("list-style-position", "outside")
	el.addStyle("margin-left", px(indent))
}

// listParagraphs turns the text into one `display: list-item` child per paragraph, so the
// browser draws the marker (disc or decimal, numbered in order) hanging outside the
// text. Empty paragraphs are plain blocks: no marker, but they keep a line's height.
func listParagraphs(el *Element, st *opendesignerv1.TextStyle, size, lh float64) {
	paras := strings.Split(strings.ReplaceAll(strings.ReplaceAll(el.Text, "\r\n", "\n"), "\r", "\n"), "\n")
	items := 0
	for _, p := range paras {
		if strings.TrimSpace(p) != "" {
			items++
		}
	}
	col := listColumn(st.GetListKind(), items)

	el.Text, el.HasText = "", false
	// The paragraphs are separate blocks: the parent must not keep their source
	// whitespace as visible lines.
	el.delStyle("white-space")
	el.addStyle("white-space", "normal")
	for _, p := range paras {
		child := &Element{Tag: "div", Text: p, HasText: true}
		child.addStyle("white-space", "pre-wrap")
		child.addStyle("overflow-wrap", "break-word")
		if strings.TrimSpace(p) == "" {
			child.addStyle("min-height", px(size*lh))
		} else {
			listItem(child, st.GetListKind(), col*size)
		}
		el.Children = append(el.Children, child)
	}
}
