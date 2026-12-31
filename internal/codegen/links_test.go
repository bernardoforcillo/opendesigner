package codegen_test

import (
	"strings"
	"testing"

	opendesignerv1 "github.com/bernardoforcillo/opendesigner/gen/opendesigner/v1"
	"github.com/bernardoforcillo/opendesigner/internal/codegen"
	. "github.com/bernardoforcillo/opendesigner/internal/codegen/samples"
)

func linkDoc(url string) *opendesignerv1.Document {
	doc := richDoc("Read the terms", nil, nil)
	doc.Nodes["t"].Meta = map[string]string{"link.url": url}
	return doc
}

func TestALinkIsALinkInTheWebCode(t *testing.T) {
	doc := linkDoc("https://x.test/a?b=1&c=2")
	html := screenHTML(t, doc)
	wantAll(t, html, "<a class=", `href="https://x.test/a?b=1&amp;c=2">Read the terms</a>`, "text-decoration: none;")
	wantAll(t, string(file(t, gen(t, doc, codegen.TargetReact, nil), "src/screens/Screen.tsx")), "<a", `href={"https://x.test/a?b=1&c=2"}`, "</a>")
	wantAll(t, string(file(t, gen(t, doc, codegen.TargetLeptos, nil), "src/screens/screen.rs")), `href="https://x.test/a?b=1&c=2"`, "</a>")
	for _, target := range []codegen.Target{codegen.TargetSwiftUI, codegen.TargetCompose} {
		out := ""
		for _, f := range gen(t, doc, target, nil).Files {
			out += string(f.Content)
		}
		wantAll(t, out, "// links to https://x.test/a?b=1&c=2")
	}
	// A heading stays a heading.
	doc.TextStyles["h"] = &opendesignerv1.TextStyleDef{Id: "h", Kind: para, OutlineLevel: 1, Style: &opendesignerv1.TextStyle{FontSize: 16}}
	doc.Nodes["t"].TextStyleId = "h"
	wantAll(t, screenHTML(t, doc), "<h1 ", `href="https://x.test/a?b=1&amp;c=2">Read the terms</a></h1>`)
}

func TestOnlySafeAddressesBecomeLinks(t *testing.T) {
	for _, u := range []string{"javascript:alert(1)", "JavaScript:alert(1)", "java\nscript:alert(1)", "data:text/html,x", "https://", "x.test", "{{Url}}", "https://x.test/a b"} {
		if out := screenHTML(t, linkDoc(u)); strings.Contains(out, "<a ") {
			t.Errorf("%q became a link:\n%s", u, out)
		}
	}
	for _, u := range []string{"mailto:me@x.test", "tel:+391234", "http://x.test"} {
		wantAll(t, screenHTML(t, linkDoc(u)), `href="`+u+`"`)
	}
}

func TestALinkDoesNotHoldAnother(t *testing.T) {
	doc := linkDoc("https://in.test")
	doc.Nodes[doc.Nodes["t"].GetParentId()].Meta = map[string]string{"link.url": "https://out.test"}
	out := screenHTML(t, doc)
	wantAll(t, out, `href="https://out.test"`)
	if strings.Contains(out, "in.test") {
		t.Errorf("a link inside a link:\n%s", out)
	}
}

func TestAnImageSaysWhatItsAlternativeTextSays(t *testing.T) {
	alt := func(name string, meta map[string]string) string {
		doc := screenDoc(func(b *B, s string) { b.Add("i", s, name, 0, 0, 90, 60, Image("abc123")) })
		doc.Nodes["i"].Meta = meta
		assets := codegen.FuncAssets(func(string) ([]byte, error) { return []byte("\x89PNG\r\n\x1a\n"), nil })
		return string(file(t, gen(t, doc, codegen.TargetHTML, assets), "screen.html"))
	}
	wantAll(t, alt("Hero", nil), `alt="Hero"`)
	wantAll(t, alt("IMG_1234.PNG", nil), `alt=""`)
	wantAll(t, alt("IMG_1234.png", map[string]string{"alt": "A lake at dawn"}), `alt="A lake at dawn"`)
	wantAll(t, alt("Hero", map[string]string{"alt": ""}), `alt=""`)
	wantAll(t, alt("Hero", map[string]string{"link.url": "https://x.test"}), `href="https://x.test">`, `<img`)
	// The keyboard cannot reach an <a> with `display: contents`: the link has the picture's box.
	if out := alt("Hero", map[string]string{"link.url": "https://x.test"}); strings.Contains(out, "contents") || !strings.Contains(out, "width: 90px;") {
		t.Errorf("the link has no box:\n%s", out)
	}
}

func TestALinkInAComponentWorksInItsInstances(t *testing.T) {
	home := func(doc *opendesignerv1.Document) string {
		return string(file(t, gen(t, doc, codegen.TargetReact, nil), "src/screens/Home.tsx"))
	}
	doc := buttonDoc()
	doc.Nodes["ma"].Meta = map[string]string{"link.url": "https://in.test"}
	// The master itself, and the two instances that show it (i2 shows the other member).
	if n := strings.Count(htmlContaining(t, doc, "in.test"), `href="https://in.test"`); n != 3 {
		t.Errorf("%d links, want 3", n)
	}
	wantAll(t, string(file(t, gen(t, doc, codegen.TargetReact, nil), "src/components/Button.tsx")), `href="https://in.test"`)
	wantAll(t, home(doc), "<Button />")

	// An instance with a link of its own cannot hold the component's: it is written out, with the outer one.
	doc.Nodes["i1"].Meta = map[string]string{"link.url": "https://out.test"}
	out := home(doc)
	wantAll(t, out, `href="https://out.test"`, `<Button size="L" />`)
	if strings.Contains(out, "<Button />") {
		t.Errorf("a link inside a link, through the component:\n%s", out)
	}
	if n := strings.Count(out, "in.test"); n != 2 { // the master, and i3
		t.Errorf("%d inner links, want 2:\n%s", n, out)
	}

	// A component drawn inside a linked frame still links from an instance outside of it.
	doc = buttonDoc()
	doc.Nodes["ma"].Meta = map[string]string{"link.url": "https://in.test"}
	doc.Nodes["s2"] = &opendesignerv1.Node{Id: "s2", ParentId: "page1", OrderKey: "b", Name: "Other", Visible: true, Opacity: 1, X: 500, Width: 400, Height: 300, Meta: map[string]string{"link.url": "https://out.test"}, Shape: &opendesignerv1.Node_Frame{Frame: &opendesignerv1.FrameNode{}}}
	doc.Nodes["ma"].ParentId = "s2"
	if n := strings.Count(home(doc), "in.test"); n != 1 { // i3, inline; i1 calls the component
		t.Errorf("%d links, want 1:\n%s", n, home(doc))
	}
}

// The page says the language it is written in, in every project that has one.
func TestExportedPageSaysItsLanguage(t *testing.T) {
	for _, target := range []codegen.Target{codegen.TargetHTML, codegen.TargetReact, codegen.TargetLeptos} {
		d := linkDoc("https://example.com")
		d.Settings = &opendesignerv1.DocSettings{Book: &opendesignerv1.BookMetadata{Language: "ita"}}
		out, err := codegen.Generate(d, codegen.Options{Target: target}, nil)
		if err != nil {
			t.Fatal(err)
		}
		pages := 0
		for _, f := range out.Files {
			if !strings.HasSuffix(f.Path, ".html") {
				continue
			}
			pages++
			if !strings.Contains(string(f.Content), `<html lang="it">`) {
				t.Errorf("%s: %s does not say it is in Italian", target, f.Path)
			}
		}
		if pages == 0 {
			t.Errorf("%s: no page", target)
		}
	}
}
