package codegen

import (
	"regexp"
	"slices"
	"strings"
	"unicode/utf16"

	opendesignerv1 "github.com/bernardoforcillo/opendesigner/gen/opendesigner/v1"
)

// tokenRE is TOKEN_RE of web/src/store/textTokens.ts: the markers the content of a text may hold.
var tokenRE = regexp.MustCompile(`\[\^[^\]\n]*\]|\[#[^\]\n]*\]|\[@[0-9A-Za-z_-]{4,64}\]|\[\*[^\]\n]*\]|\[=[A-Za-z0-9_-]{1,40}\]|\[>[A-Za-z0-9_-]{1,40}(?::(?:page|text))?\]|\[![^\]\n]*\]|\[\?[A-Za-z0-9_ -]{1,40}\]|\[/\?\]`)

// visibleTextNode is the text without what is never drawn: editorial notes, index entries, named places,
// the markers of anchored objects, the markers of conditional text and the text of a condition the document
// hides. Notes ([^...], [*...]) and cross-references stay as they are written: their numbers belong to pages.
func visibleTextNode(doc *opendesignerv1.Document, t *opendesignerv1.TextNode) *opendesignerv1.TextNode {
	content := t.GetContent()
	marks := tokenRE.FindAllStringIndex(content, -1)
	if len(marks) == 0 {
		return t
	}
	hidden := map[string]bool{}
	for _, c := range doc.GetSettings().GetConditions() {
		hidden[c.GetName()] = !c.GetVisible()
	}
	var cuts [][2]int // bytes
	type open struct {
		name string
		at   int
	}
	var stack []open
	for _, m := range marks {
		switch content[m[0]+1] {
		case '!', '#', '=', '@':
			cuts = append(cuts, [2]int{m[0], m[1]})
		case '?':
			stack = append(stack, open{content[m[0]+2 : m[1]-1], m[0]})
			cuts = append(cuts, [2]int{m[0], m[1]})
		case '/':
			from := m[0]
			if n := len(stack); n > 0 {
				if hidden[stack[n-1].name] {
					from = stack[n-1].at
				}
				stack = stack[:n-1]
			}
			cuts = append(cuts, [2]int{from, m[1]})
		}
	}
	for _, o := range stack { // never closed: to the end of the text
		if hidden[o.name] {
			cuts = append(cuts, [2]int{o.at, len(content)})
		}
	}
	if len(cuts) == 0 {
		return t
	}
	slices.SortFunc(cuts, func(a, b [2]int) int { return a[0] - b[0] })
	merged := cuts[:1]
	for _, c := range cuts[1:] {
		if last := &merged[len(merged)-1]; c[0] <= last[1] {
			last[1] = max(last[1], c[1])
		} else {
			merged = append(merged, c)
		}
	}

	out := &opendesignerv1.TextNode{Style: t.GetStyle()}
	units := func(s string) int { return len(utf16.Encode([]rune(s))) }
	var kept strings.Builder
	var gone [][2]int // the cuts in UTF-16 units, as the runs count
	dropped := map[int]bool{}
	at, pos := 0, 0
	for _, c := range merged {
		kept.WriteString(content[at:c[0]])
		from := pos + units(content[at:c[0]])
		pos = from + units(content[c[0]:c[1]])
		gone = append(gone, [2]int{from, pos})
		at = c[1]
		// A line break that goes merges two paragraphs, and the first keeps its style.
		before := strings.Count(content[:c[0]], "\n")
		for k := 1; k <= strings.Count(content[c[0]:c[1]], "\n"); k++ {
			dropped[before+k] = true
		}
	}
	kept.WriteString(content[at:])
	out.Content = kept.String()
	for i, id := range t.GetParagraphStyles() {
		if !dropped[i] {
			out.ParagraphStyles = append(out.ParagraphStyles, id)
		}
	}
	move := func(p int32) int32 {
		removed := 0
		for _, g := range gone {
			if int(p) <= g[0] {
				break
			}
			removed += min(int(p), g[1]) - g[0]
		}
		return p - int32(removed)
	}
	for _, r := range t.GetRuns() {
		if a, b := move(r.GetStart()), move(r.GetEnd()); a < b {
			out.Runs = append(out.Runs, &opendesignerv1.TextRun{Start: a, End: b, StyleId: r.GetStyleId()})
		}
	}
	return out
}
