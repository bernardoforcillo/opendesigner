package codegen

import (
	"fmt"
	"testing"

	"google.golang.org/protobuf/proto"

	opendesignerv1 "github.com/bernardoforcillo/opendesigner/gen/opendesigner/v1"
	"github.com/bernardoforcillo/opendesigner/internal/core"
)

func connectorDoc(route, head string) (*opendesignerv1.Document, *opendesignerv1.Node) {
	doc := core.NewDocument("d", "d")
	page := doc.GetPages()[0].GetId()
	rect := func(id, parent string, x, y, w, h float64) {
		doc.Nodes[id] = &opendesignerv1.Node{Id: id, ParentId: parent, OrderKey: id, Visible: true, X: x, Y: y, Width: w, Height: h,
			Shape: &opendesignerv1.Node_Rect{Rect: &opendesignerv1.RectNode{}}}
	}
	rect("s", page, 500, 100, 400, 400)
	doc.Nodes["s"].Shape = &opendesignerv1.Node_Frame{Frame: &opendesignerv1.FrameNode{}}
	rect("a", "s", 10, 20, 50, 50)
	// The second end is in a group, which has no size of its own.
	rect("g", "s", 20, 200, 0, 0)
	doc.Nodes["g"].Shape = &opendesignerv1.Node_Group{Group: &opendesignerv1.GroupNode{}}
	rect("b", "g", 40, 20, 80, 40)
	// The path in the document is the one it was made with, somewhere else.
	rect("c", "s", 300, 300, 10, 10)
	c := doc.Nodes["c"]
	c.Meta = map[string]string{metaConnectorFrom: "a", metaConnectorTo: "g", metaConnectorRoute: route, metaConnectorHead: head}
	c.Strokes = []*opendesignerv1.Stroke{{Weight: 2}}
	c.Shape = &opendesignerv1.Node_Vector{Vector: &opendesignerv1.VectorNode{Subpaths: []*opendesignerv1.SubPath{{Anchors: []*opendesignerv1.Anchor{{}, {X: 10, Y: 10}}}}}}
	return doc, c
}

// pathsOf: every anchor in the space the node is in.
func pathsOf(n *opendesignerv1.Node) string {
	out := ""
	for _, sp := range n.GetVector().GetSubpaths() {
		out += "["
		for _, a := range sp.GetAnchors() {
			out += fmt.Sprintf("(%.2f %.2f)", n.GetX()+a.GetX(), n.GetY()+a.GetY())
		}
		out += "]"
	}
	return out
}

// The expected points are those of the editor (web/src/vector/connector.ts) for the same boxes.
func TestAConnectorIsExportedBetweenItsShapes(t *testing.T) {
	for _, tc := range []struct{ route, head, want string }{
		{"straight", "none", "[(43.33 70.00)(93.33 220.00)]"},
		{"elbow", "end", "[(35.00 70.00)(35.00 145.00)(100.00 145.00)(100.00 220.00)][(105.21 209.19)(100.00 220.00)(94.79 209.19)]"},
	} {
		doc, c := connectorDoc(tc.route, tc.head)
		b := &builder{doc: doc}
		if got := pathsOf(b.followEnds(c)); got != tc.want {
			t.Errorf("%s: %s, want %s", tc.route, got, tc.want)
		}
	}
}

func TestAConnectorWithoutAnEndIsLeftAlone(t *testing.T) {
	doc, c := connectorDoc("straight", "both")
	b := &builder{doc: doc}
	if heads := len(b.followEnds(c).GetVector().GetSubpaths()); heads != 3 {
		t.Errorf("%d paths, want the line and two heads", heads)
	}
	before := proto.Clone(c)
	delete(doc.Nodes, "b") // the group holds nothing now
	if got := b.followEnds(c); got != c || !proto.Equal(before, c) {
		t.Errorf("an arrow to an empty group changed: %v", got)
	}
	delete(doc.Nodes, "a")
	if b.followEnds(c) != c {
		t.Error("an arrow from a shape that is gone changed")
	}
}
