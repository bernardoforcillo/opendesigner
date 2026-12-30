package codegen_test

import (
	"strings"
	"testing"

	opendesignerv1 "github.com/bernardoforcillo/opendesigner/gen/opendesigner/v1"
	"github.com/bernardoforcillo/opendesigner/internal/codegen"
	. "github.com/bernardoforcillo/opendesigner/internal/codegen/samples"
)

const (
	para = opendesignerv1.TextStyleKind_TEXT_STYLE_KIND_PARAGRAPH
	char = opendesignerv1.TextStyleKind_TEXT_STYLE_KIND_CHARACTER
)

func richDoc(content string, paras []string, runs []*opendesignerv1.TextRun, defs ...*opendesignerv1.TextStyleDef) *opendesignerv1.Document {
	doc := screenDoc(func(b *B, s string) {
		b.Add("t", s, "T", 10, 10, 200, 80, TextStyled(content, &opendesignerv1.TextStyle{FontSize: 16}))
	})
	doc.TextStyles = map[string]*opendesignerv1.TextStyleDef{}
	for _, d := range defs {
		doc.TextStyles[d.GetId()] = d
	}
	t := doc.Nodes["t"].GetText()
	t.ParagraphStyles, t.Runs = paras, runs
	return doc
}

func wantAll(t *testing.T, out string, want ...string) {
	t.Helper()
	for _, w := range want {
		if !strings.Contains(out, w) {
			t.Errorf("missing %q in:\n%s", w, out)
		}
	}
}

func TestTrackingAndLinesInTheExport(t *testing.T) {
	st := &opendesignerv1.TextStyle{FontSize: 16, LetterSpacing: 1.5, Underline: true, Strikethrough: true, Color: C(1, 0, 0)}
	wantAll(t, typeHTML(t, "x", st), "letter-spacing: 1.5px;", "text-decoration: underline line-through;", "color: #f00;")
	doc := screenDoc(func(b *B, s string) { b.Add("t", s, "T", 0, 0, 90, 20, TextStyled("x", st)) })
	all := func(target codegen.Target) (out string) {
		for _, f := range gen(t, doc, target, nil).Files {
			out += string(f.Content)
		}
		return
	}
	wantAll(t, all(codegen.TargetSwiftUI), ".tracking(1.5)", ".underline()", ".strikethrough()")
	wantAll(t, all(codegen.TargetCompose), "letterSpacing = 1.5.sp", "TextDecoration.combine(")
}

// A run counts UTF-16 units: the emoji before the bold word is two.
func TestRunsBecomeSpans(t *testing.T) {
	bold := &opendesignerv1.TextStyleDef{Id: "b", Kind: char, Style: &opendesignerv1.TextStyle{FontWeight: "700"}}
	doc := richDoc("😀 pay now <b>", nil, []*opendesignerv1.TextRun{{Start: 3, End: 6, StyleId: "b"}, {Start: 7, End: 99, StyleId: "gone"}}, bold)
	html := screenHTML(t, doc)
	wantAll(t, html, `>😀 <span class="span-`, `">pay</span> now &lt;b&gt;</div>`, "font-weight: 700;")
	wantAll(t, string(file(t, gen(t, doc, codegen.TargetReact, nil), "src/screens/Screen.tsx")), `{"😀 "}`, `{"pay"}`, `{" now <b>"}`)
	wantAll(t, string(file(t, gen(t, doc, codegen.TargetLeptos, nil), "src/screens/screen.rs")), `"😀 "`, `"pay"`)
}

func TestParagraphStylesBecomeBlocks(t *testing.T) {
	base := &opendesignerv1.TextStyleDef{Id: "h0", Kind: para, SpaceBefore: 9, Style: &opendesignerv1.TextStyle{FontWeight: "600"}}
	head := &opendesignerv1.TextStyleDef{Id: "h", Kind: para, BasedOn: "h0", SpaceAfter: 12, Style: &opendesignerv1.TextStyle{FontSize: 30}}
	num := &opendesignerv1.TextStyleDef{Id: "n", Kind: para, ListKind: opendesignerv1.ListKind_LIST_KIND_NUMBERED, ListNumberStyle: "i", ListMarker: "(#)", ListIndent: 20}
	html := screenHTML(t, richDoc("Title\none\r\ntwo\n\nend", []string{"h", "n", "n", "", "h"}, nil, base, head, num))
	wantAll(t, html, ">Title</div>", "font-size: 30px;", "font-weight: 600;", "padding-bottom: 12px;", "padding-top: 9px;",
		">(i)</span>one</div>", ">(ii)</span>two</div>", "padding-left: 20px;", "text-indent: -20px;", "min-height: 19.2px;", ">end</div>")
	if strings.Count(html, "padding-top") != 1 || strings.Count(html, "padding-bottom") != 1 {
		t.Errorf("the space before the first paragraph and after the last must not be written:\n%s", html)
	}
}

func TestSuperscriptInALine(t *testing.T) {
	sup := &opendesignerv1.TextStyleDef{Id: "s", Kind: char, Style: &opendesignerv1.TextStyle{Script: opendesignerv1.TextScript_TEXT_SCRIPT_SUPER}}
	wantAll(t, screenHTML(t, richDoc("m2", nil, []*opendesignerv1.TextRun{{Start: 1, End: 2, StyleId: "s"}}, sup)), "vertical-align: 5.76px;", "font-size: 9.28px;", "line-height: 0;")
	// The other field a style can say it in (what set_text_style writes).
	sup.Style = &opendesignerv1.TextStyle{TextScript: opendesignerv1.TextScript_TEXT_SCRIPT_SUPER}
	wantAll(t, screenHTML(t, richDoc("m2", nil, []*opendesignerv1.TextRun{{Start: 1, End: 2, StyleId: "s"}}, sup)), "vertical-align: 5.28px;", "font-size: 10.4px;", "line-height: 0;")
}

// What is never drawn is not in the code either, and the runs still cover the same words.
func TestPrivateMarkersStayOutOfTheCode(t *testing.T) {
	bold := &opendesignerv1.TextStyleDef{Id: "b", Kind: char, Style: &opendesignerv1.TextStyle{FontWeight: "700"}}
	head := &opendesignerv1.TextStyleDef{Id: "h", Kind: para, Style: &opendesignerv1.TextStyle{FontSize: 30}}
	content := "😀[!ask legal] Buy[#sales] now[?old] was\n20[/?]\n[?new]Only today[/?][^fine print]"
	at := int32(len("😀[!ask legal] Buy[#sales] ") - 2) // the emoji: 4 bytes, 2 units
	doc := richDoc(content, []string{"", "", "h"}, []*opendesignerv1.TextRun{{Start: at, End: at + 3, StyleId: "b"}}, bold, head)
	doc.Settings = &opendesignerv1.DocSettings{Conditions: []*opendesignerv1.TextCondition{{Name: "old"}, {Name: "new", Visible: true}}}
	html := screenHTML(t, doc)
	wantAll(t, html, "😀 Buy <span", ">now</span></div>", ">Only today[^fine print]</div>", "font-size: 30px;")
	for _, no := range []string{"legal", "sales", "was", "[?", "[/?]"} {
		if strings.Contains(html, no) {
			t.Errorf("%q must not reach the code:\n%s", no, html)
		}
	}
	all := screenHTML(t, richDoc("[!only a note]", nil, nil))
	if strings.Contains(all, "only a note") {
		t.Errorf("a text that is only a note is drawn:\n%s", all)
	}
}

// A heading style given to the whole text, as the panel does, makes a heading too.
func TestAWholeTextInAHeadingStyle(t *testing.T) {
	h := &opendesignerv1.TextStyleDef{Id: "h", Kind: para, OutlineLevel: 1, Style: &opendesignerv1.TextStyle{FontSize: 30}}
	doc := richDoc("Welcome", nil, nil, h)
	doc.Nodes["t"].TextStyleId = "h"
	html := screenHTML(t, doc)
	wantAll(t, html, ">Welcome</h1>", "margin: 0;", "font-size: 30px;")
}

// A paragraph with a heading level is a heading; the size and weight the browser would give it are its own.
func TestHeadingLevelsBecomeHeadings(t *testing.T) {
	h := &opendesignerv1.TextStyleDef{Id: "h", Kind: para, OutlineLevel: 2, Style: &opendesignerv1.TextStyle{}}
	deep := &opendesignerv1.TextStyleDef{Id: "d", Kind: para, OutlineLevel: 9, Style: &opendesignerv1.TextStyle{FontSize: 12}}
	doc := richDoc("One\nbody\n\nDeep", []string{"h", "", "h", "d"}, nil, h, deep)
	html := screenHTML(t, doc)
	wantAll(t, html, ">One</h2>", ">body</div>", ">Deep</h6>", "margin: 0;", "font-size: 16px;", "font-weight: 400;")
	if strings.Count(html, "</h2>") != 1 {
		t.Errorf("an empty paragraph is not a heading:\n%s", html)
	}
	wantAll(t, string(file(t, gen(t, doc, codegen.TargetReact, nil), "src/screens/Screen.tsx")), "<h2", "</h2>")
}

// allFiles is everything a target writes for one text, warnings after it.
func allFiles(t *testing.T, target codegen.Target, content string, st *opendesignerv1.TextStyle) string {
	t.Helper()
	res := gen(t, screenDoc(func(b *B, s string) { b.Add("t", s, "T", 0, 0, 90, 80, TextStyled(content, st)) }), target, nil)
	out := ""
	for _, f := range res.Files {
		out += string(f.Content)
	}
	return out + strings.Join(res.Warnings, "\n")
}

// The line of a subscript is through the subscript: on the block it was drawn below it.
func TestTheLineOfAScriptIsOnTheScript(t *testing.T) {
	st := &opendesignerv1.TextStyle{FontSize: 20, Strikethrough: true, Script: opendesignerv1.TextScript_TEXT_SCRIPT_SUB}
	html := typeHTML(t, "low", st)
	if n := strings.Count(html, "text-decoration: line-through;"); n != 1 {
		t.Errorf("%d lines, want one:\n%s", n, html)
	}
	span := html[strings.Index(html, ".span-"):]
	wantAll(t, span[:strings.Index(span, "}")], "text-decoration: line-through;", "vertical-align:")
	wantAll(t, allFiles(t, codegen.TargetSwiftUI, "low", st), ".strikethrough()")
}

// The browser stretches the space between the letters with them; the canvas adds it afterwards.
func TestTrackingOfAWideTextInTheExport(t *testing.T) {
	st := &opendesignerv1.TextStyle{FontSize: 20, LetterSpacing: 6, HorizontalScale: 1.5}
	wantAll(t, typeHTML(t, "wide", st), "letter-spacing: 4px;", "scaleX(1.5)")
	wantAll(t, allFiles(t, codegen.TargetSwiftUI, "wide", st), ".tracking(6)", "the width of the letters")
	wantAll(t, allFiles(t, codegen.TargetCompose, "wide", st), "letterSpacing = 6.sp", "the width of the letters")
}

func TestVerticalWritingInTheExport(t *testing.T) {
	st := &opendesignerv1.TextStyle{FontSize: 20, LetterSpacing: 6, WritingMode: opendesignerv1.WritingMode_WRITING_MODE_VERTICAL_RL}
	html := typeHTML(t, "縦書き", st)
	wantAll(t, html, "writing-mode: vertical-rl;", "text-orientation: upright;", "height: 80px;", "word-break: break-all;")
	if strings.Contains(html, "letter-spacing") {
		t.Errorf("the canvas does not space a column:\n%s", html)
	}
	wantAll(t, allFiles(t, codegen.TargetCompose, "縦書き", st), "vertical writing")
}

// The native targets have no text-transform: the case was lost.
func TestCaseInTheNativeExport(t *testing.T) {
	upper := &opendesignerv1.TextStyle{TextCase: opendesignerv1.TextCase_TEXT_CASE_UPPER}
	title := &opendesignerv1.TextStyle{TextCase: opendesignerv1.TextCase_TEXT_CASE_TITLE}
	for _, target := range []codegen.Target{codegen.TargetSwiftUI, codegen.TargetCompose} {
		wantAll(t, allFiles(t, target, "Pay now", upper), `"PAY NOW"`)
		wantAll(t, allFiles(t, target, "PAY now", title), `"Pay Now"`)
	}
}
