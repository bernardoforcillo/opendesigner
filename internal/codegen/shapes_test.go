package codegen_test

import (
	"strings"
	"testing"

	opendesignerv1 "github.com/bernardoforcillo/opendesigner/gen/opendesigner/v1"
	"github.com/bernardoforcillo/opendesigner/internal/codegen"
	. "github.com/bernardoforcillo/opendesigner/internal/codegen/samples"
)

func shapeOpt(s any) Opt {
	return func(n *opendesignerv1.Node) {
		switch v := s.(type) {
		case *opendesignerv1.PolygonNode:
			n.Shape = &opendesignerv1.Node_Polygon{Polygon: v}
		case *opendesignerv1.StarNode:
			n.Shape = &opendesignerv1.Node_Star{Star: v}
		case *opendesignerv1.EllipseNode:
			n.Shape = &opendesignerv1.Node_Ellipse{Ellipse: v}
		case *opendesignerv1.RectNode:
			n.Shape = &opendesignerv1.Node_Rect{Rect: v}
		}
	}
}

func strokeOpt(s *opendesignerv1.Stroke) Opt {
	return func(n *opendesignerv1.Node) { n.Strokes = []*opendesignerv1.Stroke{s} }
}

func shapeHTML(t *testing.T, fill func(b *B, s string)) string {
	t.Helper()
	out := gen(t, screenDoc(fill), codegen.TargetHTML, nil)
	return string(file(t, out, "screen.html"))
}

func TestPolygonAndStarAreInlineSvgPaths(t *testing.T) {
	html := shapeHTML(t, func(b *B, s string) {
		b.Add("p", s, "Hexagon", 10, 10, 100, 100, shapeOpt(&opendesignerv1.PolygonNode{Sides: 6}), Fill(Solid(C(1, 0, 0))))
		b.Add("st", s, "Star", 150, 10, 100, 100, shapeOpt(&opendesignerv1.StarNode{Points: 5, InnerRatio: 0.4}), Fill(Solid(C(0, 0, 1))))
	})
	if strings.Count(html, "<svg") != 2 {
		t.Fatalf("want two inline svgs:\n%s", html)
	}
	// The hexagon's first vertex is at the top: M50 0.
	if !strings.Contains(html, `d="M50 0L`) {
		t.Errorf("hexagon path missing:\n%s", html)
	}
	// No hairline stroke on a shape without a stroke.
	if strings.Contains(html, `stroke-width="1.5"`) {
		t.Errorf("a shape without a stroke got the vector hairline:\n%s", html)
	}
}

func TestStarStrokeKeepsItsSide(t *testing.T) {
	star := func(align opendesignerv1.StrokeAlign) func(b *B, s string) {
		return func(b *B, s string) {
			b.Add("st", s, "Star", 10, 10, 100, 100, shapeOpt(&opendesignerv1.StarNode{Points: 5, InnerRatio: 0.4}), Fill(Solid(C(0, 0, 1))),
				strokeOpt(&opendesignerv1.Stroke{Paint: Solid(C(0, 0, 0)), Weight: 6, Align: align}))
		}
	}
	inside := shapeHTML(t, star(opendesignerv1.StrokeAlign_STROKE_ALIGN_INSIDE))
	for _, want := range []string{`<clipPath id="c-st">`, `clip-rule="evenodd"`, `clip-path="url(#c-st)"`, `stroke-width="12"`, `stroke-miterlimit="10"`} {
		if !strings.Contains(inside, want) {
			t.Errorf("inside stroke: %s missing:\n%s", want, inside)
		}
	}
	if outside := shapeHTML(t, star(opendesignerv1.StrokeAlign_STROKE_ALIGN_OUTSIDE)); !strings.Contains(outside, `d="M-61 -61H161V161H-61Z M50 0`) {
		t.Errorf("outside stroke: the clip must be everything around the star:\n%s", outside)
	}
	if center := shapeHTML(t, star(opendesignerv1.StrokeAlign_STROKE_ALIGN_CENTER)); strings.Contains(center, "clipPath") || !strings.Contains(center, `stroke-width="6"`) {
		t.Errorf("a centred stroke needs no clip:\n%s", center)
	}
	jsx := ""
	for _, f := range gen(t, screenDoc(star(opendesignerv1.StrokeAlign_STROKE_ALIGN_INSIDE)), codegen.TargetReact, nil).Files {
		jsx += string(f.Content)
	}
	if !strings.Contains(jsx, `clipPath="url(#c-st)"`) || !strings.Contains(jsx, `clipRule="evenodd"`) {
		t.Errorf("React clip missing:\n%s", jsx)
	}
	// Compose and SwiftUI draw it centred, at its own weight.
	swift := ""
	for _, f := range gen(t, screenDoc(star(opendesignerv1.StrokeAlign_STROKE_ALIGN_INSIDE)), codegen.TargetSwiftUI, nil).Files {
		swift += string(f.Content)
	}
	if !strings.Contains(swift, "lineWidth: 6") {
		t.Errorf("SwiftUI stroke must keep its weight:\n%s", swift)
	}
}

func TestArcRingAndSmoothedRectangleCodegen(t *testing.T) {
	html := shapeHTML(t, func(b *B, s string) {
		b.Add("a", s, "Pie", 10, 10, 100, 100, shapeOpt(&opendesignerv1.EllipseNode{ArcSweep: 90}), Fill(Solid(C(1, 0, 0))))
		b.Add("r", s, "Ring", 150, 10, 100, 100, shapeOpt(&opendesignerv1.EllipseNode{InnerRatio: 0.5}), Fill(Solid(C(1, 0, 0))))
		b.Add("q", s, "Squircle", 10, 150, 100, 100, shapeOpt(&opendesignerv1.RectNode{CornerRadius: 20, CornerSmoothing: 0.8}), Fill(Solid(C(1, 0, 0))))
		b.Add("plain", s, "Plain", 150, 150, 100, 100, Fill(Solid(C(1, 0, 0))))
	})
	if strings.Count(html, "<svg") != 3 {
		t.Fatalf("pie, ring and squircle are svgs, the plain rectangle is not:\n%s", html)
	}
	// A ring is two contours, filled even-odd.
	if !strings.Contains(html, `fill-rule="evenodd"`) {
		t.Errorf("no even-odd fill:\n%s", html)
	}
}

func TestPerSideStrokeIsOneBandPerSide(t *testing.T) {
	html := shapeHTML(t, func(b *B, s string) {
		b.Add("r", s, "Card", 10, 10, 100, 100, Fill(Solid(C(1, 1, 1))), strokeOpt(&opendesignerv1.Stroke{
			Paint: Solid(C(0, 0, 0)), Weight: 6, Align: opendesignerv1.StrokeAlign_STROKE_ALIGN_INSIDE,
			Sides: &opendesignerv1.StrokeSides{Bottom: 6, Left: 2},
		}))
	})
	if !strings.Contains(html, "inset 0 -6px 0 0 #000") || !strings.Contains(html, "inset 2px 0 0 0 #000") {
		t.Errorf("per-side bands missing:\n%s", html)
	}
	if strings.Contains(html, "inset 0 0 0 6px") {
		t.Errorf("the uniform ring was written too:\n%s", html)
	}
}

func TestAngularAndDiamondGradientCSS(t *testing.T) {
	stops := []Stop{S(0, C(1, 0, 0)), S(1, C(0, 0, 1))}
	html := shapeHTML(t, func(b *B, s string) {
		b.Add("a", s, "Angular", 10, 10, 100, 100, Fill(&opendesignerv1.Paint{Kind: &opendesignerv1.Paint_Angular{Angular: gradient(0.5, 0.5, 1, 0.5, stops)}}))
		b.Add("d", s, "Diamond", 150, 10, 100, 100, Fill(&opendesignerv1.Paint{Kind: &opendesignerv1.Paint_Diamond{Diamond: gradient(0.5, 0.5, 1, 0.5, stops)}}))
	})
	if !strings.Contains(html, "conic-gradient(from 90deg at 50px 50px") {
		t.Errorf("no conic gradient:\n%s", html)
	}
	// The diamond is four quadrant layers (exact), not the old radial approximation.
	if !strings.Contains(html, "linear-gradient(45deg,#f00 0%,#00f 50%),linear-gradient(135deg") || !strings.Contains(html, "background-size: 50px 50px,50px 50px,50px 50px,50px 50px") {
		t.Errorf("no diamond layers:\n%s", html)
	}
	if strings.Contains(html, "radial-gradient") {
		t.Errorf("the diamond still uses the radial approximation:\n%s", html)
	}
	// SwiftUI and Compose parse the CSS back and keep the approximation.
	swift := string(file(t, gen(t, screenDoc(func(b *B, s string) {
		b.Add("d", s, "Diamond", 150, 10, 100, 100, Fill(&opendesignerv1.Paint{Kind: &opendesignerv1.Paint_Diamond{Diamond: gradient(0.5, 0.5, 1, 0.5, stops)}}))
	}), codegen.TargetSwiftUI, nil), "Sources/Screens/Screen.swift"))
	if !strings.Contains(swift, "RadialGradient") {
		t.Errorf("swiftui lost the diamond fill:\n%s", swift)
	}
}

func TestVectorAngularAndDiamondArePatterns(t *testing.T) {
	tri := Vector(Sub(true, Pt(0, 0, 0, 0, 0, 0), Pt(100, 0, 0, 0, 0, 0), Pt(50, 80, 0, 0, 0, 0)))
	stops := []Stop{S(0, C(1, 0, 0)), S(1, C(0, 0, 1))}
	html := shapeHTML(t, func(b *B, s string) {
		b.Add("a", s, "Angular", 10, 10, 100, 80, tri, Fill(&opendesignerv1.Paint{Kind: &opendesignerv1.Paint_Angular{Angular: gradient(0.5, 0.5, 1, 0.5, stops)}}))
		b.Add("d", s, "Diamond", 150, 10, 100, 80, tri, Fill(&opendesignerv1.Paint{Kind: &opendesignerv1.Paint_Diamond{Diamond: gradient(0.5, 0.5, 1, 0.5, stops)}}))
	})
	// No more flat first-stop fallback: both fill their path with a pattern.
	if strings.Count(html, `fill="url(#g-a)"`) != 1 || strings.Count(html, `fill="url(#g-d)"`) != 1 {
		t.Fatalf("paths should reference the patterns:\n%s", html)
	}
	if strings.Count(html, "<pattern") != 2 {
		t.Errorf("want two patterns:\n%s", html)
	}
	// Angular: 120 wedges. Diamond: 4 quadrant gradients and 4 rects.
	if got := strings.Count(html, "<path d=\"M50 40L"); got != 120 {
		t.Errorf("angular wedges = %d, want 120", got)
	}
	if got := strings.Count(html, "<linearGradient"); got != 4 {
		t.Errorf("diamond gradients = %d, want 4", got)
	}
	// The first wedge starts pointing along +x (P2 is to the right of P1), red; the last ends near blue.
	if !strings.Contains(html, `<path d="M50 40L`) || !strings.Contains(html, `fill="#fe0001"`) {
		t.Errorf("first wedge should be nearly the first stop:\n%s", html)
	}
	// Diamond ramps: the top right quadrant runs from the centre toward (cx+L/2, cy-L/2).
	if !strings.Contains(html, `x1="50" y1="40" x2="75" y2="15"`) {
		t.Errorf("top right ramp missing:\n%s", html)
	}
}

func gradient(x1, y1, x2, y2 float64, stops []Stop) *opendesignerv1.GradientPaint {
	g := &opendesignerv1.GradientPaint{X1: x1, Y1: y1, X2: x2, Y2: y2}
	for _, s := range stops {
		g.Stops = append(g.Stops, &opendesignerv1.GradientStop{Color: s.C, Position: s.At})
	}
	return g
}

func TestArrowheadsFollowTheOpenPathEnds(t *testing.T) {
	line := func(n *opendesignerv1.Node) {
		n.Shape = &opendesignerv1.Node_Vector{Vector: &opendesignerv1.VectorNode{Subpaths: []*opendesignerv1.SubPath{{Anchors: []*opendesignerv1.Anchor{{X: 0, Y: 0}, {X: 100, Y: 0}}}}}}
	}
	html := shapeHTML(t, func(b *B, s string) {
		b.Add("l", s, "Line", 10, 10, 100, 0, line, strokeOpt(&opendesignerv1.Stroke{
			Paint: Solid(C(0, 0, 0)), Weight: 2, EndCap: opendesignerv1.ArrowHead_ARROW_HEAD_TRIANGLE, StartCap: opendesignerv1.ArrowHead_ARROW_HEAD_ARROW,
		}))
	})
	// The triangle's tip is the path's end point (100,0); the arrow's V ends at the start point (0,0).
	if !strings.Contains(html, `d="M100 0L92 3.6L92 -3.6Z"`) {
		t.Errorf("end triangle missing:\n%s", html)
	}
	if !strings.Contains(html, "L0 0L") {
		t.Errorf("start arrow missing:\n%s", html)
	}
}

func TestSmoothedCornerStartsFurtherAlongTheEdge(t *testing.T) {
	// With smoothing 1 and radius 20 the top-right curve starts (1+1)*20 = 40 before the corner.
	html := shapeHTML(t, func(b *B, s string) {
		b.Add("q", s, "Squircle", 0, 0, 200, 200, shapeOpt(&opendesignerv1.RectNode{CornerRadius: 20, CornerSmoothing: 1}), Fill(Solid(C(1, 0, 0))))
	})
	if !strings.Contains(html, "C") || !strings.Contains(html, `d="M`) {
		t.Fatalf("no path:\n%s", html)
	}
	// The path starts on the top edge, where the top-right curve begins: 40 before the corner at x=200.
	if !strings.Contains(html, `d="M160 0C`) {
		t.Errorf("the top-right curve should start 40 before the corner:\n%s", html)
	}
}
