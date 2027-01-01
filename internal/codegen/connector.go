package codegen

import (
	"math"

	"google.golang.org/protobuf/proto"

	opendesignerv1 "github.com/bernardoforcillo/opendesigner/gen/opendesigner/v1"
	"github.com/bernardoforcillo/opendesigner/internal/core"
)

// CONNECTORS in the export. A vector whose meta has `connector.from` / `connector.to` is redrawn between
// those two nodes by the editor (web/src/store/connectors.ts is its twin): the path in the document is the
// one it was made with, and exporting that left the arrow where the shapes had been before they moved.

const (
	metaConnectorFrom  = "connector.from"
	metaConnectorTo    = "connector.to"
	metaConnectorRoute = "connector.route"
	metaConnectorHead  = "connector.head"
)

type point struct{ x, y float64 }

// extent grows over the boxes added to it.
type extent struct {
	minX, minY, maxX, maxY float64
	some                   bool
}

func (e *extent) add(m affine, w, h float64) {
	for _, p := range [][2]float64{{0, 0}, {w, 0}, {w, h}, {0, h}} {
		x, y := m.apply(p[0], p[1])
		if !e.some {
			e.minX, e.minY, e.maxX, e.maxY, e.some = x, y, x, y, true
			continue
		}
		e.minX, e.minY = math.Min(e.minX, x), math.Min(e.minY, y)
		e.maxX, e.maxY = math.Max(e.maxX, x), math.Max(e.maxY, y)
	}
}

func (e extent) center() point   { return point{(e.minX + e.maxX) / 2, (e.minY + e.maxY) / 2} }
func (e extent) width() float64  { return e.maxX - e.minX }
func (e extent) height() float64 { return e.maxY - e.minY }

// reach adds what `n` covers to `e`; m maps n's parent space to the target. Groups and instances have no
// size of their own: it is that of what they hold.
func (b *builder) reach(e *extent, n *opendesignerv1.Node, m affine) {
	own := localAffine(n).then(m)
	switch s := n.GetShape().(type) {
	case *opendesignerv1.Node_Group:
		if _, live := booleanOpOf(n); live {
			if v := b.liveBoolean(n); v != nil {
				e.add(localAffine(v).then(m), v.GetWidth(), v.GetHeight())
			}
			return
		}
		for _, k := range core.ChildrenOf(b.doc, n.GetId()) {
			if k.GetVisible() {
				b.reach(e, k, own)
			}
		}
	case *opendesignerv1.Node_Instance:
		if root := b.doc.GetNodes()[b.doc.GetComponents()[s.Instance.GetComponentId()].GetRootNodeId()]; root != nil {
			e.add(own, root.GetWidth(), root.GetHeight())
		}
	default:
		e.add(own, n.GetWidth(), n.GetHeight())
	}
}

// followEnds returns the connector `n` with its path between its two ends, or `n` itself when it is not a
// connector or an end is gone.
func (b *builder) followEnds(n *opendesignerv1.Node) *opendesignerv1.Node {
	meta := n.GetMeta()
	from, to := meta[metaConnectorFrom], meta[metaConnectorTo]
	if n.GetVector() == nil || from == "" || to == "" || from == to {
		return n
	}
	into, ok := ContainerToWorld(b.doc, n.GetParentId()).Invert()
	first, last := b.doc.GetNodes()[from], b.doc.GetNodes()[to]
	if !ok || first == nil || last == nil {
		return n
	}
	var ends [2]extent
	for i, end := range []*opendesignerv1.Node{first, last} {
		b.reach(&ends[i], end, ContainerToWorld(b.doc, end.GetParentId()).then(into))
		if !ends[i].some {
			return n
		}
	}
	weight := 1.0
	if len(n.GetStrokes()) > 0 {
		weight = n.GetStrokes()[0].GetWeight()
	}
	line := connectorLine(ends[0], ends[1], meta[metaConnectorRoute] == "elbow")
	if len(line) < 2 {
		return n
	}
	paths := [][]point{line}
	size := 8 + weight*2
	if meta[metaConnectorHead] != "none" {
		paths = append(paths, arrowHead(line[len(line)-2], line[len(line)-1], size))
	}
	if meta[metaConnectorHead] == "both" {
		paths = append(paths, arrowHead(line[1], line[0], size))
	}
	box := extent{}
	for _, path := range paths {
		for _, p := range path {
			box.add(affine{1, 0, 0, 1, p.x, p.y}, 0, 0)
		}
	}
	v := &opendesignerv1.VectorNode{}
	for _, path := range paths {
		if len(path) == 0 {
			continue
		}
		sp := &opendesignerv1.SubPath{}
		for _, p := range path {
			sp.Anchors = append(sp.Anchors, &opendesignerv1.Anchor{X: round2(p.x - box.minX), Y: round2(p.y - box.minY)})
		}
		v.Subpaths = append(v.Subpaths, sp)
	}
	out := proto.Clone(n).(*opendesignerv1.Node)
	out.Shape = &opendesignerv1.Node_Vector{Vector: v}
	out.X, out.Y, out.Width, out.Height, out.Rotation = round2(box.minX), round2(box.minY), round2(box.width()), round2(box.height()), 0
	return out
}

// connectorLine: the corners of the line, from the edge of one box to the edge of the other.
func connectorLine(a, b extent, elbow bool) []point {
	ca, cb := a.center(), b.center()
	if !elbow {
		return []point{leaves(a, cb), leaves(b, ca)}
	}
	side := func(forward bool, near, far float64) float64 {
		if forward {
			return far
		}
		return near
	}
	var line []point
	if math.Abs(cb.x-ca.x)-(a.width()+b.width())/2 >= math.Abs(cb.y-ca.y)-(a.height()+b.height())/2 {
		right := cb.x >= ca.x
		start, end := side(right, a.minX, a.maxX), side(!right, b.minX, b.maxX)
		mid := (start + end) / 2
		line = []point{{start, ca.y}, {mid, ca.y}, {mid, cb.y}, {end, cb.y}}
	} else {
		down := cb.y >= ca.y
		start, end := side(down, a.minY, a.maxY), side(!down, b.minY, b.maxY)
		mid := (start + end) / 2
		line = []point{{ca.x, start}, {ca.x, mid}, {cb.x, mid}, {cb.x, end}}
	}
	out := line[:1]
	for _, p := range line[1:] {
		if p != out[len(out)-1] {
			out = append(out, p)
		}
	}
	return out
}

// leaves: where the line from the center of `e` toward `target` leaves the box.
func leaves(e extent, target point) point {
	c := e.center()
	dx, dy := target.x-c.x, target.y-c.y
	if dx == 0 && dy == 0 {
		return c
	}
	t := math.Inf(1)
	if dx != 0 {
		t = e.width() / 2 / math.Abs(dx)
	}
	if dy != 0 {
		t = math.Min(t, e.height()/2/math.Abs(dy))
	}
	return point{c.x + dx*t, c.y + dy*t}
}

// arrowHead is an open V at `tip`, pointing along from -> tip.
func arrowHead(from, tip point, size float64) []point {
	dx, dy := tip.x-from.x, tip.y-from.y
	l := math.Hypot(dx, dy)
	if l == 0 {
		return nil
	}
	ux, uy := dx/l, dy/l
	sin, cos := math.Sincos(math.Pi / 7)
	wing := func(s float64) point {
		return point{tip.x - size*(ux*cos-s*uy*sin), tip.y - size*(uy*cos+s*ux*sin)}
	}
	return []point{wing(1), tip, wing(-1)}
}
