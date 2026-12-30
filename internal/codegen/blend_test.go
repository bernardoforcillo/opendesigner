package codegen_test

import (
	"github.com/bernardoforcillo/opendesigner/internal/codegen"
	"os"
	"strings"
	"testing"

	opendesignerv1 "github.com/bernardoforcillo/opendesigner/gen/opendesigner/v1"
	. "github.com/bernardoforcillo/opendesigner/internal/codegen/samples"
	"google.golang.org/protobuf/types/known/fieldmaskpb"
)

// TestBlendAndEffectsInTheExport: blend mode, inner shadow, background blur and a
// second drop shadow come out as CSS.
func TestBlendAndEffectsInTheExport(t *testing.T) {
	doc := screenDoc(func(b *B, s string) {
		b.Add("card", s, "Card", 20, 20, 100, 100, Fill(Solid(C(1, 0, 0))))
	})
	black := &opendesignerv1.Color{A: 0.5}
	apply(t, doc, &opendesignerv1.Op{Kind: &opendesignerv1.Op_SetProps{SetProps: &opendesignerv1.SetProperties{
		Id: "card",
		Patch: &opendesignerv1.Node{
			BlendMode: opendesignerv1.BlendMode_BLEND_MODE_MULTIPLY,
			Effects: []*opendesignerv1.Effect{
				{Kind: &opendesignerv1.Effect_DropShadow{DropShadow: &opendesignerv1.DropShadow{Color: black, OffsetX: 1, OffsetY: 2, Blur: 3}}},
				{Kind: &opendesignerv1.Effect_DropShadow{DropShadow: &opendesignerv1.DropShadow{Color: black, OffsetX: 4, OffsetY: 5, Blur: 6}}},
				{Kind: &opendesignerv1.Effect_InnerShadow{InnerShadow: &opendesignerv1.InnerShadow{Color: black, OffsetY: 7, Blur: 8}}},
				{Kind: &opendesignerv1.Effect_BackgroundBlur{BackgroundBlur: &opendesignerv1.BackgroundBlur{Radius: 9}}},
			},
		},
		Mask: &fieldmaskpb.FieldMask{Paths: []string{"blend_mode", "effects"}},
	}}})
	html := screenHTML(t, doc)
	for _, want := range []string{
		"mix-blend-mode: multiply;",
		"box-shadow: 1px 2px 3px rgba(0,0,0,0.5),4px 5px 6px rgba(0,0,0,0.5),inset 0 7px 8px rgba(0,0,0,0.5);",
		"backdrop-filter: blur(9px);",
	} {
		if !strings.Contains(html, want) {
			t.Errorf("missing %q in:\n%s", want, html)
		}
	}
}

// TestImageFillsInTheExport: an image paint is a background-image sized by its mode, with the
// asset copied; a missing asset keeps the flat grey.
func TestImageFillsInTheExport(t *testing.T) {
	png := []byte("\x89PNG\r\n\x1a\nxyz")
	hash := strings.Repeat("c", 64)
	src := codegen.FuncAssets(func(h string) ([]byte, error) {
		if h == hash {
			return png, nil
		}
		return nil, os.ErrNotExist
	})
	for mode, want := range map[opendesignerv1.ImageScaleMode]string{
		opendesignerv1.ImageScaleMode_IMAGE_SCALE_MODE_UNSPECIFIED: "background-size: cover;",
		opendesignerv1.ImageScaleMode_IMAGE_SCALE_MODE_FIT:         "background-size: contain;",
		opendesignerv1.ImageScaleMode_IMAGE_SCALE_MODE_TILE:        "background-repeat: repeat;",
	} {
		doc := screenDoc(func(b *B, s string) { b.Add("card", s, "Card", 20, 20, 100, 100) })
		doc.Nodes["card"].Fills = []*opendesignerv1.Paint{{Kind: &opendesignerv1.Paint_Image{Image: &opendesignerv1.ImagePaint{AssetHash: hash, Mode: mode}}}}
		out := gen(t, doc, codegen.TargetHTML, src)
		html := string(file(t, out, "screen.html"))
		if !strings.Contains(html, "background-image: url(assets/"+hash+".png);") || !strings.Contains(html, want) {
			t.Errorf("mode %v:\n%s", mode, html)
		}
		if got := file(t, out, "assets/"+hash+".png"); string(got) != string(png) {
			t.Errorf("mode %v: asset not copied", mode)
		}
	}
	doc := screenDoc(func(b *B, s string) { b.Add("card", s, "Card", 20, 20, 100, 100) })
	doc.Nodes["card"].Fills = []*opendesignerv1.Paint{{Kind: &opendesignerv1.Paint_Image{Image: &opendesignerv1.ImagePaint{AssetHash: strings.Repeat("d", 64)}}}}
	html := string(file(t, gen(t, doc, codegen.TargetHTML, src), "screen.html"))
	if strings.Contains(html, "background-image") || !strings.Contains(html, "background-color: #ccc;") {
		t.Errorf("missing asset must keep the flat grey:\n%s", html)
	}
}

// TestMasksInTheExport: the siblings above a mask sit in a wrapper clipped by its outline;
// the mask itself is not drawn; a rotated mask is not applied.
func TestMasksInTheExport(t *testing.T) {
	build := func(rot float64) *opendesignerv1.Document {
		doc := screenDoc(func(b *B, s string) {
			b.Add("below", s, "Below", 0, 0, 10, 10)
			b.Add("mask", s, "Mask", 20, 20, 60, 40, Ellipse())
			b.Add("above", s, "Above", 0, 0, 200, 200)
		})
		doc.Nodes["mask"].IsMask = true
		doc.Nodes["mask"].Rotation = rot
		return doc
	}
	html := string(file(t, gen(t, build(0), codegen.TargetHTML, nil), "screen.html"))
	if !strings.Contains(html, "clip-path: ellipse(30px 20px at 50px 40px);") {
		t.Errorf("no clip:\n%s", html)
	}
	if strings.Contains(html, `data-node-id="mask"`) {
		t.Error("the mask must not be drawn")
	}
	wrap := strings.Index(html, `<div class="div-`)
	if wrap < 0 || strings.Index(html, `data-node-id="above"`) < wrap || strings.Index(html, `data-node-id="below"`) > wrap {
		t.Errorf("only what is above the mask is clipped:\n%s", html)
	}
	rotated := string(file(t, gen(t, build(30), codegen.TargetHTML, nil), "screen.html"))
	if strings.Contains(rotated, "clip-path") {
		t.Error("a rotated mask is not applied")
	}
	react := gen(t, build(0), codegen.TargetReact, nil)
	for _, f := range react.Files {
		if strings.HasSuffix(f.Path, ".tsx") && strings.Contains(string(f.Content), "clip-path") {
			return
		}
	}
	t.Error("react export lost the clip")
}

// TestLiveBooleanGroupsInTheExport: a group with boolean.op draws as ONE vector of the result
// (its shapes are not emitted), and the operation matters.
func TestLiveBooleanGroupsInTheExport(t *testing.T) {
	build := func(op string) *opendesignerv1.Document {
		doc := screenDoc(func(b *B, s string) {
			b.Add("g", s, "Cut", 0, 0, 0, 0, Group(), Fill(Solid(C(0, 0, 1))), Meta("boolean.op", op))
			b.Add("big", "g", "Big", 10, 10, 100, 100, Rect(0))
			b.Add("small", "g", "Small", 30, 30, 20, 20, Rect(0))
		})
		return doc
	}
	sub := string(file(t, gen(t, build("subtract"), codegen.TargetHTML, nil), "screen.html"))
	if !strings.Contains(sub, "<path") || strings.Contains(sub, `data-node-id="big"`) || strings.Contains(sub, `data-node-id="small"`) {
		t.Fatalf("subtract:\n%s", sub)
	}
	// Subtracting the small square leaves a hole: two rings in the path (two M commands).
	if n := strings.Count(sub, "M"); n < 2 {
		t.Errorf("a hole needs two outlines:\n%s", sub)
	}
	uni := string(file(t, gen(t, build("union"), codegen.TargetHTML, nil), "screen.html"))
	if sub == uni {
		t.Error("the operation must change the result")
	}
	if !strings.Contains(uni, "width: 100px;") || !strings.Contains(uni, "height: 100px;") {
		t.Errorf("union box:\n%s", uni)
	}
}

// TestMeshFillInTheExport: CSS has no mesh gradient, so the code gets the grid's average color.
func TestMeshFillInTheExport(t *testing.T) {
	doc := screenDoc(func(b *B, s string) { b.Add("card", s, "Card", 20, 20, 100, 100) })
	c := func(r, g, b float32) *opendesignerv1.Color { return &opendesignerv1.Color{R: r, G: g, B: b, A: 1} }
	doc.Nodes["card"].Fills = []*opendesignerv1.Paint{{Kind: &opendesignerv1.Paint_Mesh{Mesh: &opendesignerv1.MeshPaint{
		Rows: 2, Cols: 2, Colors: []*opendesignerv1.Color{c(1, 0, 0), c(1, 0, 0), c(0, 0, 1), c(0, 0, 1)},
	}}}}
	html := screenHTML(t, doc)
	// The average of two reds and two blues is (0.5, 0, 0.5) = #800080.
	if !strings.Contains(html, "background-color: #800080;") {
		t.Errorf("want the average color:\n%s", html)
	}
	if w := strings.Join(gen(t, doc, codegen.TargetHTML, nil).Warnings, "\n"); !strings.Contains(w, `"Card": the mesh gradient`) {
		t.Errorf("the loss is not told: %q", w)
	}
}

// What the canvas draws and the code cannot is told, once each, and not lost in silence.
func TestWhatTheCodeCannotDrawIsTold(t *testing.T) {
	black := Solid(C(0, 0, 0))
	doc := screenDoc(func(b *B, s string) {
		b.Add("card", s, "Card", 20, 20, 100, 100, Rect(0), Fill(black), StrokeOpt(4, 2, Linear(0, 0, 1, 0, S(0, C(1, 0, 0)), S(1, C(0, 0, 1)))))
		b.Add("line", s, "Line", 20, 20, 100, 100, Vector(Sub(false, Pt(0, 0, 0, 0, 0, 0), Pt(90, 0, 0, 0, 0, 0))), StrokeOpt(4, 1, black))
		b.Add("plain", s, "Plain", 20, 20, 100, 100, Rect(0), Fill(black), StrokeOpt(4, 2, black), Shadow(C(0, 0, 0), 1, 1, 4))
	})
	doc.Nodes["line"].Strokes[0].WidthProfile = []*opendesignerv1.WidthPoint{{Position: 0}, {Position: 1, Left: 2, Right: 2}}
	doc.Nodes["card"].Effects = []*opendesignerv1.Effect{
		{Kind: &opendesignerv1.Effect_Noise{Noise: &opendesignerv1.Noise{Density: 0.5}}},
		{Kind: &opendesignerv1.Effect_GradientFeather{GradientFeather: &opendesignerv1.GradientFeather{StartOpacity: 1}}},
	}
	w := gen(t, doc, codegen.TargetHTML, nil).Warnings
	all := strings.Join(w, "\n")
	for _, want := range []string{`"Card": the gradient, image`, `"Card": the noise`, `"Card": the gradient feather`, `"Line": the variable width`} {
		if strings.Count(all, want) != 1 {
			t.Errorf("want %q once in:\n%s", want, all)
		}
	}
	if strings.Contains(all, "Plain") {
		t.Errorf("nothing is lost on the plain one:\n%s", all)
	}
}

// The opacity is of the drawing, not of its fill and its stroke one by one.
func TestOpacityOfAFilledAndStrokedPath(t *testing.T) {
	doc := screenDoc(func(b *B, s string) {
		b.Add("tri", s, "Tri", 20, 20, 100, 100, Vector(Sub(true, Pt(0, 0, 0, 0, 0, 0), Pt(90, 0, 0, 0, 0, 0), Pt(45, 80, 0, 0, 0, 0))), Fill(Solid(C(0, 0, 1))), StrokeOpt(4, 1, Solid(C(0, 0, 0))), Opacity(0.5))
	})
	html := screenHTML(t, doc)
	if strings.Contains(html, `opacity="`) || !strings.Contains(html, "opacity: 0.5;") {
		t.Errorf("one opacity, on the drawing:\n%s", html)
	}
}

// The shadow is of the box and its border: it starts where the border ends.
func TestShadowOfABorderedBox(t *testing.T) {
	doc := screenDoc(func(b *B, s string) {
		b.Add("out", s, "Out", 20, 20, 100, 100, Rect(0), Fill(Solid(C(0, 0, 1))), StrokeOpt(6, 3, Solid(C(0, 0, 0))), Shadow(C(0, 0, 0), 4, 6, 8))
		b.Add("in", s, "In", 20, 20, 100, 100, Rect(0), Fill(Solid(C(0, 0, 1))), StrokeOpt(6, 2, Solid(C(0, 0, 0))), Shadow(C(0, 0, 0), 4, 6, 8))
	})
	wantAll(t, screenHTML(t, doc), "box-shadow: 0 0 0 6px #000,4px 6px 8px 6px #000;", "box-shadow: inset 0 0 0 6px #000,4px 6px 8px #000;")
	swift := string(file(t, gen(t, doc, codegen.TargetSwiftUI, nil), "Sources/Screens/Screen.swift"))
	if strings.Count(swift, ".shadow(color:") != 2 {
		t.Errorf("both cast one:\n%s", swift)
	}
}

// A star has no box to put an inset shadow in: the code says it left it out. A rectangle keeps it.
func TestInnerShadowOfAStarIsReported(t *testing.T) {
	doc := screenDoc(func(b *B, s string) {
		b.Add("star", s, "Star", 20, 20, 100, 100, Rect(0), Fill(Solid(C(0, 0, 1))))
		b.Add("box", s, "Box", 20, 20, 100, 100, Rect(0), Fill(Solid(C(0, 0, 1))))
	})
	doc.Nodes["star"].Shape = &opendesignerv1.Node_Star{Star: &opendesignerv1.StarNode{Points: 5, InnerRatio: 0.5}}
	for _, id := range []string{"star", "box"} {
		doc.Nodes[id].Effects = []*opendesignerv1.Effect{{Kind: &opendesignerv1.Effect_InnerShadow{InnerShadow: &opendesignerv1.InnerShadow{Color: C(0, 0, 0), OffsetY: 2, Blur: 4}}}}
	}
	all := strings.Join(gen(t, doc, codegen.TargetHTML, nil).Warnings, "\n")
	if !strings.Contains(all, `"Star": the inner shadow`) || strings.Contains(all, "Box") {
		t.Errorf("the star's, and only that:\n%s", all)
	}
}

// Around a circle, a rounded corner or a turned box the two rings of a centred stroke leave a light line between them: it is
// one outline there. A straight box keeps its rings, and what can take the focus keeps its outline for it.
func TestCentredStrokeInOneRing(t *testing.T) {
	doc := screenDoc(func(b *B, s string) {
		black := StrokeOpt(6, 1, Solid(C(0, 0, 0)))
		b.Add("round", s, "Round", 20, 20, 100, 100, Ellipse(), Fill(Solid(C(0, 0, 1))), black)
		b.Add("straight", s, "Straight", 20, 140, 100, 100, Rect(0), Fill(Solid(C(0, 0, 1))), black)
		b.Add("link", s, "Link", 20, 260, 100, 100, Rect(8), Fill(Solid(C(0, 0, 1))), black)
	})
	doc.Nodes["link"].Meta = map[string]string{"link.url": "https://example.com"}
	html := screenHTML(t, doc)
	wantAll(t, html, "outline: 6px solid #000;", "outline-offset: -3px;", "box-shadow: 0 0 0 3px #000,inset 0 0 0 3px #000;")
	if strings.Count(html, "outline:") != 1 || strings.Count(html, "box-shadow:") != 2 {
		t.Errorf("one outline and two pairs of rings:\n%s", html)
	}
	swift := string(file(t, gen(t, doc, codegen.TargetSwiftUI, nil), "Sources/Screens/Screen.swift"))
	if strings.Count(swift, "lineWidth: 6") != 3 {
		t.Errorf("the native targets draw the three strokes:\n%s", swift)
	}
}
