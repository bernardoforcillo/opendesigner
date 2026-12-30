package codegen_test

import (
	"strings"
	"testing"

	opendesignerv1 "github.com/bernardoforcillo/opendesigner/gen/opendesigner/v1"
	"github.com/bernardoforcillo/opendesigner/internal/codegen"
	. "github.com/bernardoforcillo/opendesigner/internal/codegen/samples"
	"google.golang.org/protobuf/proto"
)

func poster(w, h float64) *opendesignerv1.Document {
	b := New("doc", "Poster")
	b.Add("bg", "page1", "Background", 0, 0, 300, 400, Rect(0), Fill(Solid(C(1, 0, 0))))
	b.Add("t", "page1", "Headline", 20, 40, 200, 60, Text("OPEN AIR", 40, "700", opendesignerv1.TextAlign_TEXT_ALIGN_LEFT))
	b.Doc.Pages[0].Name, b.Doc.Pages[0].Width, b.Doc.Pages[0].Height = "Front", w, h
	return b.Doc
}

func TestASizedPageIsOneScreen(t *testing.T) {
	doc := poster(300, 400)
	before := proto.Clone(doc)
	out := gen(t, doc, codegen.TargetHTML, nil)
	html := string(file(t, out, "index.html")) + string(file(t, out, "front.html"))
	wantAll(t, html, "width: 300px;", "height: 400px;", "overflow: hidden;", ">OPEN AIR</div>", `data-node-id="bg"`, "left: 20px;")
	if len(out.Warnings) != 0 {
		t.Errorf("a whole page is not an approximation: %v", out.Warnings)
	}
	if !proto.Equal(before, doc) {
		t.Error("the caller's document changed")
	}
	for _, target := range []codegen.Target{codegen.TargetReact, codegen.TargetLeptos, codegen.TargetSwiftUI, codegen.TargetCompose} {
		n := 0
		for _, f := range gen(t, doc, target, nil).Files {
			n += strings.Count(string(f.Content), `"OPEN AIR"`)
		}
		if n != 1 {
			t.Errorf("%s: the headline is written %d times", target, n)
		}
	}
}

func TestAnUnboundedPageStillExportsItsElements(t *testing.T) {
	out := gen(t, poster(0, 0), codegen.TargetHTML, nil)
	file(t, out, "background.html")
	file(t, out, "headline.html")
	if len(out.Warnings) != 1 {
		t.Errorf("warnings = %v", out.Warnings)
	}
}

// A story that runs on to the next page keeps all its words, and the page it only continues on is not exported blank.
func TestAStoryThatRunsOnIsNotCut(t *testing.T) {
	doc := poster(300, 400)
	doc.Nodes["t"].Meta = map[string]string{"text.next": "u"}
	next := proto.Clone(doc.Pages[0]).(*opendesignerv1.Page)
	next.Id, next.Name = "page2", "Back"
	doc.Pages = append(doc.Pages, next)
	u := proto.Clone(doc.Nodes["t"]).(*opendesignerv1.Node)
	u.Id, u.ParentId, u.Meta = "u", "page2", nil
	u.GetText().Content = ""
	doc.Nodes["u"] = u
	out := gen(t, doc, codegen.TargetHTML, nil)
	for _, f := range out.Files {
		if strings.Contains(string(f.Content), "overflow: hidden;") {
			t.Errorf("%s cuts the story", f.Path)
		}
		if f.Path == "back.html" {
			t.Error("a blank page is exported")
		}
	}
	if len(out.Warnings) != 1 || !strings.Contains(out.Warnings[0], `page "Front"`) {
		t.Errorf("warnings = %v", out.Warnings)
	}
}
