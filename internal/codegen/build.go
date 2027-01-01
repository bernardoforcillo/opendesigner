package codegen

import (
	"fmt"
	"math"
	"regexp"
	"slices"
	"sort"
	"strings"

	opendesignerv1 "github.com/bernardoforcillo/opendesigner/gen/opendesigner/v1"
	"github.com/bernardoforcillo/opendesigner/internal/core"
	"google.golang.org/protobuf/proto"
)

// Document -> IR. All the drawing SEMANTICS live here (what the canvas
// draws, and how to say it in CSS); the renderers in html.go and react.go make
// no drawing decisions, they only write the syntax.
//
// Layout conventions:
//   - auto layout: the frame becomes flexbox (direction, gap, padding, justify/
//     align) and the children that the core lays out are IN FLOW
//     (position:relative, flex-shrink:0); the core has already written x/y in
//     the document, nothing is recomputed here -- CSS is told to redo the same
//     arrangement;
//   - everything else: position:relative/absolute container with
//     position:absolute children at left/top = x/y (coordinates relative to the
//     parent, as in the model). In-flow children are position:relative because
//     CSS paints positioned elements above non-positioned ones regardless of
//     DOM order, and the canvas drawing order is the siblings' order.

// builder builds the IR of ONE screen.
type builder struct {
	doc    *opendesignerv1.Document
	assets AssetSource
	// files collects the copied assets (output path -> bytes); it is
	// shared between screens, so the same asset is written only once.
	files map[string][]byte
	// fileDir/urlPrefix: where assets are written and with which URL they are
	// referenced ("assets/" for html, "public/assets/" and "/assets/" for react).
	fileDir, urlPrefix string
	warnings           *[]string
	// triggers: the current screen's transitions, by element id.
	triggers map[string][]Trigger
	// anim: the current screen's animations by node id (planAnimations).
	anim map[string]*ElemAnim
	// tokensOn: bound properties read CSS custom properties (tokens.go); tokens are the ones used so far.
	tokensOn bool
	tokens   map[string]token
	slugs    *tokenSlugs
}

// bctx is the state that descends through the recursion.
type bctx struct {
	// root: the screen's root (in flow, without left/top).
	root bool
	// flowChild: the node is an in-flow child of an auto layout frame.
	flowChild bool
	// fillMain / fillCross: the node FILLS that axis of its auto layout parent (LayoutSizing)
	// and `vertical` is the parent's direction, to know which of width/height is which.
	fillMain, fillCross, vertical bool
	// grid: the parent is a GRID auto layout (fillMain/fillCross are then its width/height).
	grid bool
	// origin: the node is placed at left:0/top:0 (root of an instance's master:
	// descending into the instance subtracts the master's origin).
	origin bool
	// overrides: the overrides of the instance being descended into.
	overrides map[string]*opendesignerv1.InstanceOverride
	// hidden: the master nodes that instance hides (a false boolean component property).
	hidden map[string]bool
	// nums: the attributes number component properties write on master nodes of the
	// instance being descended into (node id -> values).
	nums map[string]nodeNums
	// swap: the nested instances that swap properties point at another component
	// (node id -> component id).
	swap map[string]string
	// bind / dyn / swapBind: while building a COMPONENT's master for the React target,
	// the nodes driven by a component property, so they export as `{prop && ...}` /
	// `{prop}` / an inline style / a slot instead of a fixed value.
	bind     map[string]propBind
	dyn      map[string][]DynStyle
	swapBind map[string]string
	// idPrefix: path of the instances traversed, for data-node-id.
	idPrefix string
	// visited: components being expanded on this branch (a master that
	// contains an instance of itself must not recurse forever).
	visited map[string]bool
}

// propBind: the component properties that show / write the text of a master node.
type propBind struct{ show, text string }

// nodeNums: number attributes written to a node by component properties (nil = untouched).
type nodeNums struct{ opacity, radius, fontSize *float64 }

// unitKey is the key of the React component an instance of `comp` can call: its
// component set, or "c:<id>" for a component outside any set that has properties;
// "" when the component has no React component (it is expanded inline).
func unitKey(comp *opendesignerv1.Component, compID string) string {
	if comp.GetSetId() != "" {
		return comp.GetSetId()
	}
	if len(comp.GetProperties()) > 0 {
		return "c:" + compID
	}
	return ""
}

func (c bctx) inInstance() bool { return c.idPrefix != "" }

// participates: the children that the core lays out in a row (core/layout.go).
func participates(n *opendesignerv1.Node) bool {
	// An absolute child is out of the flow: position:absolute at its own x/y.
	if !n.GetVisible() || n.GetLayoutPositioning() == opendesignerv1.LayoutPositioning_LAYOUT_POSITIONING_ABSOLUTE {
		return false
	}
	switch n.GetShape().(type) {
	case nil, *opendesignerv1.Node_Rect, *opendesignerv1.Node_Ellipse, *opendesignerv1.Node_Text,
		*opendesignerv1.Node_Image, *opendesignerv1.Node_Vector, *opendesignerv1.Node_Frame,
		*opendesignerv1.Node_Instance, *opendesignerv1.Node_Polygon, *opendesignerv1.Node_Star:
		return true
	}
	return false
}

// fillAxes: which axes of an auto layout parent the child fills. Like the core, fill is
// ignored on an axis the parent hugs and everywhere in a wrapping parent.
func fillAxes(al *opendesignerv1.AutoLayout, k *opendesignerv1.Node) (main, cross, vertical bool) {
	vertical = al.GetDirection() == opendesignerv1.LayoutDirection_LAYOUT_DIRECTION_VERTICAL
	hugMain, hugCross := al.GetHugWidth(), al.GetHugHeight()
	fx := k.GetLayoutSizingX() == opendesignerv1.LayoutSizing_LAYOUT_SIZING_FILL
	fy := k.GetLayoutSizingY() == opendesignerv1.LayoutSizing_LAYOUT_SIZING_FILL
	main, cross = fx, fy
	if vertical {
		hugMain, hugCross = hugCross, hugMain
		main, cross = fy, fx
	}
	if al.GetWrap() && !hugMain {
		return false, false, vertical
	}
	return main && !hugMain, cross && !hugCross, vertical
}

// applyFill turns a filling child's fixed size into CSS that fills: `flex: 1 1 0` on the main
// axis (the core shares the free space equally, which is what equal flex-grow does) and
// `align-self: stretch` across. The fixed length on that axis is dropped.
func applyFill(el *Element, c bctx) {
	if c.grid {
		if c.fillMain {
			el.delStyle("width")
			el.addStyle("justify-self", "stretch")
		}
		if c.fillCross {
			el.delStyle("height")
			el.addStyle("align-self", "stretch")
		}
		return
	}
	mainSize, crossSize := "width", "height"
	if c.vertical {
		mainSize, crossSize = "height", "width"
	}
	if c.fillMain {
		el.delStyle(mainSize)
		el.addStyle("flex", "1 1 0")
		el.addStyle("min-"+mainSize, "0")
	}
	if c.fillCross {
		el.delStyle(crossSize)
		el.addStyle("align-self", "stretch")
	}
}

func (b *builder) warn(format string, a ...any) {
	if b.warnings != nil {
		*b.warnings = append(*b.warnings, fmt.Sprintf(format, a...))
	}
}

// buildScreen builds the IR tree of screen `n`.
func (b *builder) buildScreen(n *opendesignerv1.Node) *Element {
	b.planAnimations(n)
	el := b.element(n, bctx{root: true, visited: map[string]bool{}})
	if el != nil {
		el.Notes = append(b.readyNote(n.GetId()), el.Notes...)
		settleLinks(el, false)
	}
	return el
}

// element translates a node (and its subtree). nil = nothing to emit.
func (b *builder) element(n *opendesignerv1.Node, c bctx) *Element {
	if c.hidden[n.GetId()] {
		return nil
	}
	// Variables: what is exported is what the canvas draws, so a bound property
	// takes the value of the node's active mode. (A master descended into through
	// an instance resolves in the master's own modes, not the instance's.)
	orig := n
	n = core.ResolveNode(b.doc, n)
	resolved := n
	if !n.GetVisible() {
		return nil
	}
	// A mask is not drawn. (What it clips is not exported: the code shows the
	// siblings unclipped -- documented in docs/vector.md.)
	if n.GetIsMask() && isMaskShape(n) {
		return nil
	}
	b.notInCode(n)
	var el *Element
	// A live boolean group draws as one vector (boolean.go); the shapes under it are not drawn.
	if _, live := booleanOpOf(n); live {
		v := b.liveBoolean(n)
		if v == nil {
			return nil
		}
		n = v
	}
	n = b.followEnds(n)
	switch n.GetShape().(type) {
	case *opendesignerv1.Node_Group:
		el = b.groupElement(n, c)
	case *opendesignerv1.Node_Instance:
		el = b.instanceElement(n, c)
	default:
		el = b.shapeElement(n, c)
	}
	if el == nil {
		return nil
	}
	if c.fillMain || c.fillCross {
		applyFill(el, c)
	}
	if c.grid && c.flowChild {
		gridCellCSS(el, n)
	}
	if pb, ok := c.bind[n.GetId()]; ok {
		el.ShowIf, el.TextProp = pb.show, pb.text
	}
	el.Dyn = c.dyn[n.GetId()]
	el.SwapProp = c.swapBind[n.GetId()]
	b.applyTokens(orig, resolved, el)
	el.NodeID = n.GetId()
	el.NodeName = n.GetName()
	el.Meta = n.GetMeta()
	el.Link = webLink(n)
	if !c.inInstance() {
		el.Notes = b.notes(n.GetId())
	}
	id := c.idPrefix + n.GetId()
	el.Attrs = append([]Attr{{"data-node-id", id}}, el.Attrs...)
	if tid := n.GetMeta()["test.id"]; tid != "" && !c.inInstance() { // a test.id in the master would be duplicated in every instance
		el.Attrs = insertAfterNodeID(el.Attrs, Attr{"data-testid", tid})
	}
	if !c.inInstance() {
		el.Triggers = b.triggers[n.GetId()]
		b.attachAnim(el, n)
	}
	return el
}

func insertAfterNodeID(attrs []Attr, a Attr) []Attr {
	out := make([]Attr, 0, len(attrs)+1)
	out = append(out, attrs[0], a)
	return append(out, attrs[1:]...)
}

// placement writes position/left/top.
func placement(el *Element, n *opendesignerv1.Node, c bctx) {
	switch {
	case c.root:
		el.addStyle("position", "relative")
	case c.flowChild:
		el.addStyle("position", "relative")
		el.addStyle("flex-shrink", "0")
	default:
		el.addStyle("position", "absolute")
		if c.origin {
			el.addStyle("left", "0")
			el.addStyle("top", "0")
		} else {
			el.addStyle("left", px(n.GetX()))
			el.addStyle("top", px(n.GetY()))
		}
	}
}

func rotation(el *Element, n *opendesignerv1.Node) {
	if rotates(n.GetRotation()) {
		// CSS rotates clockwise around the box centre, like the canvas:
		// same convention, no conversion.
		el.addStyle("transform", "rotate("+num(n.GetRotation())+"deg)")
	}
}

// children translates `n`'s children in drawing order.
func (b *builder) children(el *Element, n *opendesignerv1.Node, c bctx) {
	al := n.GetFrame().GetAutoLayout()
	// MASKS: the siblings after a mask go into a wrapper (same origin as this element) that
	// clips them with the mask's outline. Not in an auto layout (the mask would be a flow
	// item), and not for a rotated mask: those masks are not applied (documented).
	target := el
	kids := core.ChildrenOf(b.doc, n.GetId())
	// GRID: the cells of the in-flow children, for the targets that cannot auto-place (native_grid.go).
	cells := map[string]GridCell{}
	if al.GetMode() == opendesignerv1.LayoutMode_LAYOUT_MODE_GRID {
		var flow []*opendesignerv1.Node
		for _, k := range kids {
			if !(k.GetVisible() && k.GetIsMask() && isMaskShape(k)) && (participates(k) || b.groupFlows(k)) {
				flow = append(flow, k)
			}
		}
		cs, _, _ := core.GridCells(flow, al)
		for i, k := range flow {
			cells[k.GetId()] = GridCell{Col: cs[i].Col, Row: cs[i].Row, ColSpan: cs[i].ColSpan, RowSpan: cs[i].RowSpan, X: k.GetX(), Y: k.GetY(), W: k.GetWidth(), H: k.GetHeight()}
		}
	}
	for _, k := range kids {
		if k.GetVisible() && k.GetIsMask() && isMaskShape(k) {
			if clip, ok := maskClip(k); ok && al == nil {
				wrap := &Element{Tag: "div"}
				wrap.addStyle("position", "absolute")
				wrap.addStyle("left", "0")
				wrap.addStyle("top", "0")
				wrap.addStyle("clip-path", clip)
				target.Children = append(target.Children, wrap)
				target = wrap
			}
			continue
		}
		cc := c
		cc.root, cc.origin = false, false
		cc.flowChild = al != nil && (participates(k) || b.groupFlows(k))
		cc.fillMain, cc.fillCross, cc.vertical, cc.grid = false, false, false, false
		if cc.flowChild {
			cc.fillMain, cc.fillCross, cc.vertical = fillAxes(al, k)
			if al.GetMode() == opendesignerv1.LayoutMode_LAYOUT_MODE_GRID {
				cc.grid = true
				cc.fillMain = k.GetLayoutSizingX() == opendesignerv1.LayoutSizing_LAYOUT_SIZING_FILL && !isGroupNode(k)
				cc.fillCross = k.GetLayoutSizingY() == opendesignerv1.LayoutSizing_LAYOUT_SIZING_FILL && !isGroupNode(k)
			}
		}
		if ce := b.element(k, cc); ce != nil {
			if g, ok := cells[k.GetId()]; ok && cc.flowChild {
				ce.Cell = &g
			}
			target.Children = append(target.Children, ce)
		}
	}
}

// maskClip is the CSS clip-path of a mask node, in its parent's coordinates (the wrapper sits at
// the parent's origin). ok=false for what CSS cannot say here: a rotated mask, an empty outline.
func maskClip(m *opendesignerv1.Node) (string, bool) {
	if rotates(m.GetRotation()) {
		return "", false
	}
	x, y, w, h := m.GetX(), m.GetY(), m.GetWidth(), m.GetHeight()
	// Polygon, star, arc / ring and smoothed corners clip by their computed outline.
	if cmds := computedCmds(m); cmds != nil && w > 0 && h > 0 {
		moved := make([]cmd, len(cmds))
		for i, c := range cmds {
			moved[i] = c
			for k := 0; k+1 < 6 && c.op != 'Z'; k += 2 {
				moved[i].v[k], moved[i].v[k+1] = c.v[k]+x, c.v[k+1]+y
			}
		}
		return "path(evenodd, '" + cmdsD(moved) + "')", true
	}
	switch m.GetShape().(type) {
	case *opendesignerv1.Node_Ellipse:
		return fmt.Sprintf("ellipse(%s %s at %s %s)", px(w/2), px(h/2), px(x+w/2), px(y+h/2)), w > 0 && h > 0
	case *opendesignerv1.Node_Rect, *opendesignerv1.Node_Frame:
		r := math.Min(m.GetRect().GetCornerRadius(), math.Min(w/2, h/2))
		if _, isFrame := m.GetShape().(*opendesignerv1.Node_Frame); isFrame || r < 0 {
			r = 0
		}
		if !(w > 0 && h > 0) {
			return "", false
		}
		d := fmt.Sprintf("M%s %sH%sA%s %s 0 0 1 %s %sV%sA%s %s 0 0 1 %s %sH%sA%s %s 0 0 1 %s %sV%sA%s %s 0 0 1 %s %sZ",
			num(x+r), num(y), num(x+w-r), num(r), num(r), num(x+w), num(y+r), num(y+h-r), num(r), num(r), num(x+w-r), num(y+h),
			num(x+r), num(r), num(r), num(x), num(y+h-r), num(y+r), num(r), num(r), num(x+r), num(y))
		return "path('" + d + "')", true
	case *opendesignerv1.Node_Vector:
		var sb strings.Builder
		for _, sp := range m.GetVector().GetSubpaths() {
			if !sp.GetClosed() || len(sp.GetAnchors()) < 2 {
				continue
			}
			moved := &opendesignerv1.SubPath{Closed: true}
			for _, a := range sp.GetAnchors() {
				moved.Anchors = append(moved.Anchors, &opendesignerv1.Anchor{X: a.GetX() + x, Y: a.GetY() + y, InX: a.GetInX(), InY: a.GetInY(), OutX: a.GetOutX(), OutY: a.GetOutY()})
			}
			sb.WriteString(subpathData(moved))
		}
		if sb.Len() == 0 {
			return "", false
		}
		return "path(evenodd, '" + sb.String() + "')", true
	}
	return "", false
}

func hasVisibleKids(doc *opendesignerv1.Document, id string) bool {
	for _, k := range core.ChildrenOf(doc, id) {
		if k.GetVisible() {
			return true
		}
	}
	return false
}

// ---------------------------------------------------------------------------
// groups and instances
// ---------------------------------------------------------------------------

// groupElement: a positioned container WITHOUT paint (a group is not
// drawn). It has the node's width/height (normally 0) because the canvas
// rotation is around the centre of that box.
func (b *builder) groupElement(n *opendesignerv1.Node, c bctx) *Element {
	el := &Element{Tag: "div"}
	placement(el, n, c)
	// A group in the flow of an auto layout parent is one box of the union of its children
	// (core.GroupBounds); they hang from a zero-size anchor at the box's corner.
	if bx, ok := core.GroupBounds(b.doc, n.GetId()); ok && c.flowChild {
		el.addStyle("width", px(bx[2]-bx[0]))
		el.addStyle("height", px(bx[3]-bx[1]))
		rotation(el, n)
		anchor := &Element{Tag: "div"}
		anchor.addStyle("position", "absolute")
		anchor.addStyle("left", px(-bx[0]))
		anchor.addStyle("top", px(-bx[1]))
		b.children(anchor, n, c)
		el.Children = append(el.Children, anchor)
		return el
	}
	el.addStyle("width", px(n.GetWidth()))
	el.addStyle("height", px(n.GetHeight()))
	rotation(el, n)
	b.children(el, n, c)
	return el
}

func isGroupNode(n *opendesignerv1.Node) bool {
	_, ok := n.GetShape().(*opendesignerv1.Node_Group)
	return ok
}

// groupFlows: a visible group with something to show sits in the flow of an auto layout parent.
func (b *builder) groupFlows(k *opendesignerv1.Node) bool {
	if !isGroupNode(k) || !core.ResolveNode(b.doc, k).GetVisible() || k.GetLayoutPositioning() == opendesignerv1.LayoutPositioning_LAYOUT_POSITIONING_ABSOLUTE {
		return false
	}
	_, ok := core.GroupBounds(b.doc, k.GetId())
	return ok
}

// instanceElement expands the instance's master INLINE (no component
// extraction): a wrapper at the instance's position containing the master's
// subtree at origin 0,0, with the per-node overrides applied.
func (b *builder) instanceElement(n *opendesignerv1.Node, c bctx) *Element {
	inst := n.GetInstance()
	// A swap property of the instance this one sits in can point it at another
	// component; the variant it has chosen applies over that (core.EffectiveComponentID):
	// the base component when it is not part of a set.
	base := inst.GetComponentId()
	if to := c.swap[n.GetId()]; to != "" && b.doc.GetComponents()[to] != nil {
		base = to
	}
	compID := core.EffectiveComponentIDSwapped(b.doc, inst, c.swap[n.GetId()])
	comp := b.doc.GetComponents()[compID]
	master := b.doc.GetNodes()[comp.GetRootNodeId()]
	if comp == nil || master == nil || c.visited[base] {
		// Like the canvas: missing (or recursive) component or master = nothing.
		if comp == nil || master == nil {
			b.warn("instance %q: component %q or its master not found, omitted", n.GetName(), inst.GetComponentId())
		}
		return nil
	}
	el := &Element{Tag: "div"}
	placement(el, n, c)
	el.addStyle("width", px(n.GetWidth()))
	el.addStyle("height", px(n.GetHeight()))
	rotation(el, n)

	// What the instance changes in its master: the overrides derived from the component's
	// properties under its explicit overrides, and the nodes a false boolean hides.
	fx := core.EffectsOf(b.doc, inst, c.swap[n.GetId()])
	visited := map[string]bool{base: true}
	for k := range c.visited {
		visited[k] = true
	}
	cc := bctx{origin: true, overrides: fx.Overrides, hidden: fx.Hidden, nums: numsOf(fx), swap: fx.Swap, idPrefix: c.idPrefix + n.GetId() + "/", visited: visited}
	if ce := b.element(master, cc); ce != nil {
		el.Children = append(el.Children, ce)
	}
	// An instance of a component that exports as a React component is a call in the
	// React target, its choices travelling as props. Overrides change the content of
	// one instance and have no prop to carry them, and animation or flow wiring inside
	// cannot live in a shared component, so those stay inline.
	if key := unitKey(comp, compID); key != "" && len(inst.GetOverrides()) == 0 && isStatic(el) {
		el.Use = &ComponentUse{UnitKey: key, ComponentID: compID, Inst: inst}
	}
	return el
}

// numsOf folds the number effects of an instance into per-node attributes.
func numsOf(fx core.InstanceEffects) map[string]nodeNums {
	out := map[string]nodeNums{}
	set := func(m map[string]float64, f func(*nodeNums, *float64)) {
		for node, v := range m {
			v := v
			nn := out[node]
			f(&nn, &v)
			out[node] = nn
		}
	}
	set(fx.Opacity, func(n *nodeNums, v *float64) { n.opacity = v })
	set(fx.CornerRadius, func(n *nodeNums, v *float64) { n.radius = v })
	set(fx.FontSize, func(n *nodeNums, v *float64) { n.fontSize = v })
	return out
}

// withNums: the node with the number attributes component properties write
// (opacity on any node, the radius on a rectangle, the size on a text).
func withNums(n *opendesignerv1.Node, nn nodeNums) *opendesignerv1.Node {
	if nn.opacity == nil && nn.radius == nil && nn.fontSize == nil {
		return n
	}
	// A real clone, unlike cloneShallow: the node keeps everything else it draws with
	// (blend mode, ...). Only the nodes a number property targets get here.
	eff := proto.Clone(n).(*opendesignerv1.Node)
	if nn.opacity != nil {
		eff.Opacity = *nn.opacity
	}
	if r := eff.GetRect(); r != nil && nn.radius != nil {
		r.CornerRadius = *nn.radius
	}
	if t := eff.GetText(); t != nil && nn.fontSize != nil {
		if t.Style == nil {
			t.Style = &opendesignerv1.TextStyle{}
		}
		t.Style.FontSize = *nn.fontSize
	}
	return eff
}

// isStatic: no animation and no flow wiring anywhere in the subtree.
func isStatic(e *Element) bool {
	static := true
	e.walk(func(x *Element) {
		if x.Anim != nil || len(x.Triggers) > 0 || len(x.NavTriggers) > 0 || len(x.KeyTriggers) > 0 {
			static = false
		}
	})
	return static
}

// withOverride: the master's node with the instance's override applied
// (canvasRenderer.ts::withOverride): fills if present and, for a text, the
// content. Never the geometry.
func withOverride(n *opendesignerv1.Node, ov *opendesignerv1.InstanceOverride) *opendesignerv1.Node {
	if ov == nil {
		return n
	}
	eff := n
	if ov.GetFillsPresent() {
		eff = cloneShallow(eff)
		eff.Fills = ov.GetFills()
	}
	if ov.GetTextPresent() && eff.GetText() != nil {
		eff = cloneShallow(eff)
		eff.Shape = &opendesignerv1.Node_Text{Text: &opendesignerv1.TextNode{Content: ov.GetText(), Style: eff.GetText().GetStyle()}}
	}
	return eff
}

// cloneShallow copies the fields that withOverride can change. proto.Clone is
// not used: a node has little and a deep copy of a Node with meta and
// vectors for every instance would cost for no reason.
func cloneShallow(n *opendesignerv1.Node) *opendesignerv1.Node {
	return &opendesignerv1.Node{
		Id: n.Id, ParentId: n.ParentId, OrderKey: n.OrderKey, Name: n.Name, Visible: n.Visible, Opacity: n.Opacity,
		X: n.X, Y: n.Y, Width: n.Width, Height: n.Height, Rotation: n.Rotation,
		Fills: n.Fills, Strokes: n.Strokes, Effects: n.Effects, Shape: n.Shape, Meta: n.Meta,
	}
}

// ---------------------------------------------------------------------------
// shapes
// ---------------------------------------------------------------------------

// shapeElement: rect, ellipse, frame, text, image, vector.
func (b *builder) shapeElement(n *opendesignerv1.Node, c bctx) *Element {
	eff := withGlassExpanded(withNums(withOverride(n, c.overrides[n.GetId()]), c.nums[n.GetId()]))
	switch eff.GetShape().(type) {
	case *opendesignerv1.Node_Text:
		return b.textElement(n, eff, c)
	case *opendesignerv1.Node_Vector:
		return b.vectorElement(n, eff, c)
	case *opendesignerv1.Node_Image:
		return b.imageElement(n, eff, c)
	}
	// Polygon, star, ellipse arc / ring, rectangle with smoothed or independent corners: an inline <svg> path
	// (codegen/shapes.go).
	if v := computedVector(eff); v != nil && eff.GetWidth() > 0 && eff.GetHeight() > 0 {
		return b.vectorElement(n, v, c)
	}
	// rect / ellipse / frame. A box with a side <= 0 leaves no pixels (guard
	// of drawNode); a FRAME like that still stays a container of its children.
	_, isFrame := eff.GetShape().(*opendesignerv1.Node_Frame)
	_, isEllipse := eff.GetShape().(*opendesignerv1.Node_Ellipse)
	paintable := eff.GetWidth() > 0 && eff.GetHeight() > 0
	if !paintable && !isFrame {
		return nil
	}
	container := isFrame && hasVisibleKids(b.doc, n.GetId())
	// Opacity is "baked" into the node's own colours (mul) instead of being written
	// as CSS `opacity` for a container: the canvas sets the opacity PER NODE and does not
	// inherit it, so a frame's opacity does NOT dim its children; with CSS `opacity` it does.
	mul := 1.0
	if container {
		mul = eff.GetOpacity()
	}

	el := &Element{Tag: "div"}
	placement(el, n, c)
	el.addStyle("width", sizeOf(eff, true))
	el.addStyle("height", sizeOf(eff, false))
	al := eff.GetFrame().GetAutoLayout()
	if al != nil {
		if al.GetMode() == opendesignerv1.LayoutMode_LAYOUT_MODE_GRID {
			gridProps(el, al)
		} else {
			flexProps(el, al)
		}
	}
	if isFrame && eff.GetFrame().GetClipsContent() {
		el.addStyle("overflow", "hidden")
	}
	rotation(el, eff)
	dropShadow := ""
	if paintable {
		// Something to press or to follow keeps its outline for the focus.
		plain := !container && len(b.triggers[n.GetId()]) == 0 && webLink(n) == ""
		dropShadow = boxPaint(el, eff, isFrame, isEllipse, mul, container, plain, b.assetURL)
	}
	if !container && eff.GetOpacity() != 1 {
		el.addStyle("opacity", num(eff.GetOpacity()))
	}
	if paintable {
		setFilter(el, dropShadow, firstBlur(eff.GetEffects()))
		if bb := backgroundBlur(eff.GetEffects()); bb != nil && (isFrame || isEllipse || eff.GetRect() != nil) {
			el.addStyle("backdrop-filter", "blur("+px(bb.GetRadius())+")")
		}
	}
	if mode := blendNames[eff.GetBlendMode()]; mode != "" {
		el.addStyle("mix-blend-mode", mode)
	}
	b.children(el, n, c)
	return el
}

// sizeOf: "fit-content" for a hug axis of an auto layout frame, otherwise
// the size in px.
func sizeOf(n *opendesignerv1.Node, width bool) string {
	if al := n.GetFrame().GetAutoLayout(); al != nil {
		if width && al.GetHugWidth() || !width && al.GetHugHeight() {
			return "fit-content"
		}
	}
	if width {
		return px(n.GetWidth())
	}
	return px(n.GetHeight())
}

func flexProps(el *Element, al *opendesignerv1.AutoLayout) {
	el.addStyle("display", "flex")
	if al.GetDirection() == opendesignerv1.LayoutDirection_LAYOUT_DIRECTION_VERTICAL {
		el.addStyle("flex-direction", "column")
	}
	el.addStyle("justify-content", alignCSS(al.GetMainAlign(), true))
	cross := al.GetCrossAlign()
	if cross == opendesignerv1.LayoutAlign_LAYOUT_ALIGN_BASELINE && al.GetDirection() == opendesignerv1.LayoutDirection_LAYOUT_DIRECTION_VERTICAL {
		cross = opendesignerv1.LayoutAlign_LAYOUT_ALIGN_START // baselines only line up in a row
	}
	el.addStyle("align-items", alignCSS(cross, false))
	// WRAP (the core ignores it when the main axis hugs): the lines are `cross_spacing` apart, and
	// `gap` takes row-gap then column-gap, so the two spacings swap with the direction.
	wrap := al.GetWrap() && !((al.GetDirection() == opendesignerv1.LayoutDirection_LAYOUT_DIRECTION_VERTICAL && al.GetHugHeight()) ||
		(al.GetDirection() != opendesignerv1.LayoutDirection_LAYOUT_DIRECTION_VERTICAL && al.GetHugWidth()))
	if wrap {
		el.addStyle("flex-wrap", "wrap")
		el.addStyle("align-content", "flex-start")
		if al.GetSpacing() > 0 || al.GetCrossSpacing() > 0 {
			row, col := al.GetCrossSpacing(), al.GetSpacing()
			if al.GetDirection() == opendesignerv1.LayoutDirection_LAYOUT_DIRECTION_VERTICAL {
				row, col = al.GetSpacing(), al.GetCrossSpacing()
			}
			el.addStyle("gap", px(row)+" "+px(col))
		}
	} else if al.GetSpacing() > 0 {
		el.addStyle("gap", px(al.GetSpacing()))
	}
	if p := paddingCSS(al); p != "" {
		el.addStyle("padding", p)
	}
}

func alignCSS(a opendesignerv1.LayoutAlign, main bool) string {
	switch a {
	case opendesignerv1.LayoutAlign_LAYOUT_ALIGN_CENTER:
		return "center"
	case opendesignerv1.LayoutAlign_LAYOUT_ALIGN_END:
		return "flex-end"
	case opendesignerv1.LayoutAlign_LAYOUT_ALIGN_BASELINE:
		// Cross axis of a row only; on the main axis (and in a column) it behaves as START.
		if !main {
			return "baseline"
		}
	case opendesignerv1.LayoutAlign_LAYOUT_ALIGN_SPACE_BETWEEN:
		// On the cross axis SPACE_BETWEEN behaves as START (proto).
		if main {
			return "space-between"
		}
	}
	return "flex-start"
}

// paddingCSS: the shortest shorthand that says the same thing; "" if all zero.
func paddingCSS(al *opendesignerv1.AutoLayout) string {
	t, r, bo, l := al.GetPaddingTop(), al.GetPaddingRight(), al.GetPaddingBottom(), al.GetPaddingLeft()
	if t == 0 && r == 0 && bo == 0 && l == 0 {
		return ""
	}
	switch {
	case t == r && r == bo && bo == l:
		return px(t)
	case t == bo && l == r:
		return px(t) + " " + px(r)
	}
	return px(t) + " " + px(r) + " " + px(bo) + " " + px(l)
}

// setFilter writes `filter`: first any drop-shadow, then the blur (the canvas
// blur also applies to the shadow).
func setFilter(el *Element, dropShadow string, bl *opendesignerv1.LayerBlur) {
	var parts []string
	if dropShadow != "" {
		parts = append(parts, dropShadow)
	}
	if bl != nil {
		parts = append(parts, "blur("+px(bl.GetRadius())+")")
	}
	if len(parts) > 0 {
		el.addStyle("filter", strings.Join(parts, " "))
	}
}

// dropShadowFilter: CSS drop-shadow() equivalent to the canvas shadowBlur.
// It wants the STANDARD DEVIATION, i.e. half of shadowBlur.
func dropShadowFilter(s *opendesignerv1.DropShadow, mul float64) string {
	return fmt.Sprintf("drop-shadow(%s %s %s %s)", px(s.GetOffsetX()), px(s.GetOffsetY()), px(math.Max(0, s.GetBlur())/2), colorCSS(s.GetColor(), mul))
}

// translucent: the fill (or the node's opacity) lets the background show through.
func translucent(f fill) bool {
	if f.color.GetA() < 1 {
		return true
	}
	for _, st := range f.grad.GetStops() {
		if st.GetColor().GetA() < 1 {
			return true
		}
	}
	return false
}

// boxPaint: fill, radius, strokes, shadow of rect/ellipse/frame. It returns the
// drop-shadow() to put in the `filter` when the shadow cannot be a
// box-shadow (see below), "" otherwise.
func boxPaint(el *Element, n *opendesignerv1.Node, isFrame, isEllipse bool, mul float64, container, outline bool, assetURL func(string) (string, bool)) string {
	w, h := n.GetWidth(), n.GetHeight()
	switch {
	case isEllipse:
		el.addStyle("border-radius", "50%")
	case !isFrame:
		// The radius is clamped to half the shorter side, like roundRect.
		if r := math.Min(n.GetRect().GetCornerRadius(), math.Min(w/2, h/2)); r > 0 {
			el.addStyle("border-radius", px(r))
		}
	}
	// A FRAME without a fill is transparent: the default grey is for shapes.
	hasFill := !(isFrame && len(n.GetFills()) == 0)
	if hasFill {
		f := resolvedFill(n.GetFills())
		if f.image != nil {
			// FILL covers, FIT contains, TILE repeats at the natural size: the same three the canvas draws.
			el.addStyle("background-color", colorCSS(f.color, mul))
			if url, ok := assetURL(f.image.GetAssetHash()); ok {
				el.addStyle("background-image", "url("+url+")")
				el.addStyle("background-position", "center")
				switch f.image.GetMode() {
				case opendesignerv1.ImageScaleMode_IMAGE_SCALE_MODE_FIT:
					el.addStyle("background-size", "contain")
					el.addStyle("background-repeat", "no-repeat")
				case opendesignerv1.ImageScaleMode_IMAGE_SCALE_MODE_TILE:
					el.addStyle("background-position", "0 0")
					el.addStyle("background-repeat", "repeat")
				default:
					el.addStyle("background-size", "cover")
					el.addStyle("background-repeat", "no-repeat")
				}
			}
		} else if f.grad != nil {
			if props, ok := fillBackground(f, w, h, mul); ok {
				for _, p := range props {
					el.addStyle(p.Name, p.Value)
				}
				if f.diamond {
					el.NativeBG, _ = fillGradientCSS(f, w, h, mul)
				}
			} else {
				el.addStyle("background-color", colorCSS(f.color, mul))
			}
		} else {
			el.addStyle("background-color", colorCSS(f.color, mul))
		}
	}
	shadows := strokeRings(n.GetStrokes(), mul)
	// The two rings of a centred stroke meet on the edge of the box, and where that is not straight on the pixels a light
	// line shows between them. An outline is one ring.
	if s := loneCentredStroke(n.GetStrokes()); outline && s != nil && (isEllipse || el.style("border-radius") != "" || math.Mod(n.GetRotation(), 90) != 0) {
		shadows = nil
		el.addStyle("outline", px(s.GetWeight())+" solid "+colorCSS(toFill(s.GetPaint()).color, mul))
		el.addStyle("outline-offset", px(-s.GetWeight()/2))
	}
	dropShadow := ""
	// The shadow follows the fill: without one, the canvas would cast it from the
	// stroke alone, and box-shadow cannot do that (it shades the whole box). Documented.
	if sh := firstShadow(n.GetEffects()); sh != nil && hasFill {
		// box-shadow is NEVER painted inside the box, while the canvas shows
		// the shadow through a translucent fill: there drop-shadow() is
		// used, which shades the drawn pixels. Not for
		// containers, where the filter would also hit the children.
		if !container && translucent(resolvedFill(n.GetFills())) {
			dropShadow = dropShadowFilter(sh, 1)
		} else {
			shadows = append(shadows, shadowCSS(sh, borderReach(n.GetStrokes()), mul))
		}
	}
	// The other drop shadows (box-shadow only: they cast from the box) and the inner ones.
	if hasFill {
		shadows = append(shadows, extraShadows(n.GetEffects(), borderReach(n.GetStrokes()), mul)...)
	}
	shadows = append(shadows, innerShadows(n.GetEffects(), mul)...)
	if len(shadows) > 0 {
		el.addStyle("box-shadow", strings.Join(shadows, ","))
	}
	return dropShadow
}

// loneCentredStroke: the only stroke of a box when it is centred on its edge and as wide on every side, else nil.
func loneCentredStroke(strokes []*opendesignerv1.Stroke) *opendesignerv1.Stroke {
	var only *opendesignerv1.Stroke
	for _, s := range strokes {
		if !(s.GetWeight() > 0) {
			continue
		}
		align := strokeAlign(s.GetAlign())
		if only != nil || s.GetSides() != nil || align == opendesignerv1.StrokeAlign_STROKE_ALIGN_INSIDE || align == opendesignerv1.StrokeAlign_STROKE_ALIGN_OUTSIDE {
			return nil
		}
		only = s
	}
	return only
}

// ---------------------------------------------------------------------------
// text
// ---------------------------------------------------------------------------

const (
	defaultFontFamily = "Inter, sans-serif"
	defaultFontWeight = "400"
	defaultFontSize   = 16.0
	defaultLineHeight = 1.2
)

var plainFamily = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9 -]*$`)

var genericFamilies = map[string]bool{
	"serif": true, "sans-serif": true, "monospace": true, "cursive": true, "fantasy": true,
	"system-ui": true, "ui-sans-serif": true, "ui-serif": true, "ui-monospace": true, "ui-rounded": true,
}

// fontFamilyCSS: the document's family plus a generic fallback. Empty =
// the renderer's default (Inter, sans-serif). A list already written by the
// user is respected and completed with the generic if missing.
func fontFamilyCSS(f string) string {
	f = strings.TrimSpace(f)
	if f == "" {
		return defaultFontFamily
	}
	parts := strings.Split(f, ",")
	for i, p := range parts {
		p = strings.TrimSpace(p)
		p = strings.Trim(p, `"'`)
		if !genericFamilies[strings.ToLower(p)] && !plainFamily.MatchString(p) {
			p = "'" + strings.ReplaceAll(p, "'", `\'`) + "'"
		}
		parts[i] = p
	}
	last := strings.ToLower(strings.Trim(parts[len(parts)-1], `'"`))
	if !genericFamilies[last] {
		parts = append(parts, genericFor(parts[0]))
	}
	return strings.Join(parts, ", ")
}

func genericFor(family string) string {
	l := strings.ToLower(family)
	switch {
	case strings.Contains(l, "mono") || strings.Contains(l, "code") || strings.Contains(l, "courier"):
		return "monospace"
	case !strings.Contains(l, "sans") && (strings.Contains(l, "serif") || strings.Contains(l, "georgia") ||
		strings.Contains(l, "times") || strings.Contains(l, "garamond") || strings.Contains(l, "merriweather") ||
		strings.Contains(l, "playfair") || strings.Contains(l, "lora")):
		return "serif"
	}
	return "sans-serif"
}

// textElement: a div with the text. Style and defaults as in renderer/text.ts
// (Inter / 16 / 400 / line height 1.2), fixed width = wrap width.
//
// DECLARED DIFFERENCES from the canvas: the canvas measures glyphs and wraps
// by itself, here the browser does it (same word rules, real font metrics); the
// canvas baseline is at 0.8em from the top edge of the line, the CSS one
// depends on the font metrics (for Inter ~1px at 16px).
func (b *builder) textElement(n, eff *opendesignerv1.Node, c bctx) *Element {
	t := visibleTextNode(b.doc, eff.GetText())
	if t.GetContent() == "" && c.bind[n.GetId()].text == "" {
		return nil // the canvas does not draw empty text (unless a component prop fills it)
	}
	st := t.GetStyle()
	el := &Element{Tag: "div", Text: t.GetContent(), HasText: true}
	placement(el, n, c)
	f := resolvedFill(eff.GetFills())
	gradient := ""
	var gradientProps []Prop
	if f.grad != nil {
		if props, ok := fillBackground(f, eff.GetWidth(), eff.GetHeight(), 1); ok {
			gradient, gradientProps = props[0].Value, props
			if f.diamond {
				el.NativeBG, _ = fillGradientCSS(f, eff.GetWidth(), eff.GetHeight(), 1)
			}
		}
	}
	if eff.GetWidth() > 0 {
		el.addStyle("width", px(eff.GetWidth()))
		el.addStyle("white-space", "pre-wrap")
		el.addStyle("overflow-wrap", "break-word")
	} else {
		// Zero wrap width: the canvas does not wrap (a single line per paragraph).
		el.addStyle("white-space", "pre")
	}
	// An in-flow text carries its own height (the core uses it for layout);
	// with a gradient the gradient box is the node's, not the lines'.
	if c.flowChild || gradient != "" {
		el.addStyle("height", px(eff.GetHeight()))
	}
	size := st.GetFontSize()
	if !(size > 0) {
		size = defaultFontSize
	}
	weight := st.GetFontWeight()
	if weight == "" {
		weight = defaultFontWeight
	}
	lh := st.GetLineHeight()
	if !(lh > 0) {
		lh = defaultLineHeight
	}
	el.addStyle("font-family", fontFamilyCSS(st.GetFontFamily()))
	el.addStyle("font-size", px(size*scriptScale(st)))
	el.addStyle("font-weight", weight)
	if st.GetItalic() {
		el.addStyle("font-style", "italic")
	}
	el.addStyle("line-height", num(lh))
	switch st.GetAlign() {
	case opendesignerv1.TextAlign_TEXT_ALIGN_CENTER:
		el.addStyle("text-align", "center")
	case opendesignerv1.TextAlign_TEXT_ALIGN_RIGHT:
		el.addStyle("text-align", "right")
	}
	lineExtras(el, st)
	// A text a component property fills has no paragraphs of its own to format.
	var rich []richPara
	if c.bind[n.GetId()].text == "" {
		rich = richParagraphs(b.doc, t)
	}
	if rich == nil && st.GetWritingMode() == opendesignerv1.WritingMode_WRITING_MODE_VERTICAL_RL {
		verticalText(el, st, size, lh, eff.GetHeight())
	} else {
		textExtras(el, st, size, lh, eff.GetHeight(), c.bind[n.GetId()].text == "" && rich == nil, rotates(eff.GetRotation()))
	}
	level := b.wholeTextLevel(n)
	if rich != nil {
		richText(el, st, rich, level)
	} else if level > 0 {
		el.Tag = headingTag(level)
		el.addStyle("margin", "0")
	}
	if gradient != "" {
		for _, p := range gradientProps {
			el.addStyle(p.Name, p.Value)
		}
		el.addStyle("background-clip", "text")
		el.addStyle("-webkit-background-clip", "text")
		el.addStyle("color", "transparent")
	} else if sc := st.GetColor(); sc != nil {
		el.addStyle("color", colorCSS(sc, 1))
	} else {
		el.addStyle("color", colorCSS(f.color, 1))
	}
	// A text's stroke is ALWAYS centred on the glyph outline (like
	// strokeText in the canvas); CSS can only do one, the first.
	for _, s := range eff.GetStrokes() {
		if s.GetWeight() > 0 {
			el.addStyle("-webkit-text-stroke", px(s.GetWeight())+" "+colorCSS(toFill(s.GetPaint()).color, 1))
			break
		}
	}
	if sh := firstShadow(eff.GetEffects()); sh != nil && gradient == "" {
		el.addStyle("text-shadow", shadowCSS(sh, 0, 1))
	}
	rotation(el, eff)
	if eff.GetOpacity() != 1 {
		el.addStyle("opacity", num(eff.GetOpacity()))
	}
	if bl := firstBlur(eff.GetEffects()); bl != nil {
		el.addStyle("filter", "blur("+px(bl.GetRadius())+")")
	}
	b.children(el, n, c)
	return el
}

// ---------------------------------------------------------------------------
// images
// ---------------------------------------------------------------------------

// imageElement: <img> on the node's box, stretched (object-fit: fill = four-
// coordinate drawImage), or the canvas PLACEHOLDER if the asset is missing.
func (b *builder) imageElement(n, eff *opendesignerv1.Node, c bctx) *Element {
	if !(eff.GetWidth() > 0 && eff.GetHeight() > 0) {
		return nil
	}
	hash := eff.GetImage().GetAssetHash()
	url, ok := b.assetURL(hash)
	el := &Element{Tag: "img"}
	if !ok {
		el = &Element{Tag: "div"}
	}
	placement(el, n, c)
	el.addStyle("width", px(eff.GetWidth()))
	el.addStyle("height", px(eff.GetHeight()))
	rotation(el, eff)
	if ok {
		el.addAttr("src", url)
		el.addAttr("alt", altOf(n))
		el.addStyle("object-fit", "fill")
		el.addStyle("max-width", "none")
	} else {
		// Placeholder: same colours as the canvas (rgba(0,0,0,.06), .35 border of 1px
		// INSIDE the box) plus the cross, which in the canvas distinguishes "missing"
		// from "loading".
		el.addAttr("role", "img")
		el.addAttr("aria-label", altOf(n))
		el.addStyle("background-color", "rgba(0,0,0,0.06)")
		el.addStyle("box-shadow", "inset 0 0 0 1px rgba(0,0,0,0.35)")
		el.Children = append(el.Children, placeholderCross(eff.GetWidth(), eff.GetHeight()))
	}
	if eff.GetOpacity() != 1 {
		el.addStyle("opacity", num(eff.GetOpacity()))
	}
	// An image's shadow follows its pixels (including the PNG's alpha): hence
	// drop-shadow() and not box-shadow.
	shadow := ""
	if sh := firstShadow(eff.GetEffects()); sh != nil {
		shadow = dropShadowFilter(sh, 1)
	}
	setFilter(el, shadow, firstBlur(eff.GetEffects()))
	return el
}

func placeholderCross(w, h float64) *Element {
	svg := &Element{Tag: "svg"}
	svg.addAttr("width", num(w))
	svg.addAttr("height", num(h))
	svg.addAttr("aria-hidden", "true")
	svg.addStyle("position", "absolute")
	svg.addStyle("left", "0")
	svg.addStyle("top", "0")
	svg.addStyle("max-width", "none")
	path := &Element{Tag: "path"}
	path.addAttr("d", fmt.Sprintf("M0 0L%s %sM%s 0L0 %s", num(w), num(h), num(w), num(h)))
	path.addAttr("fill", "none")
	path.addAttr("stroke", "rgba(0,0,0,0.35)")
	svg.Children = []*Element{path}
	return svg
}

// assetURL copies the asset's bytes into the output and returns the URL used
// to reference it. ok=false if the asset is not there (or the source is unavailable).
func (b *builder) assetURL(hash string) (string, bool) {
	if hash == "" || b.assets == nil {
		if hash != "" {
			b.warn("asset %q: no asset source, placeholder", shortHash(hash))
		}
		return "", false
	}
	data, err := b.assets.Asset(hash)
	if err != nil || len(data) == 0 {
		b.warn("asset %q not found, placeholder", shortHash(hash))
		return "", false
	}
	name := hash + sniffExt(data)
	b.files[b.fileDir+name] = data
	return b.urlPrefix + name, true
}

func shortHash(h string) string {
	if len(h) > 12 {
		return h[:12]
	}
	return h
}

// sniffExt recognises the container from the magic bytes (the same four
// the editor accepts: store/assets.go), ".bin" otherwise.
func sniffExt(b []byte) string {
	switch {
	case len(b) >= 8 && string(b[:8]) == "\x89PNG\r\n\x1a\n":
		return ".png"
	case len(b) >= 3 && b[0] == 0xff && b[1] == 0xd8 && b[2] == 0xff:
		return ".jpg"
	case len(b) >= 6 && (string(b[:6]) == "GIF87a" || string(b[:6]) == "GIF89a"):
		return ".gif"
	case len(b) >= 12 && string(b[:4]) == "RIFF" && string(b[8:12]) == "WEBP":
		return ".webp"
	}
	if ext, _ := fontExt(b); ext != "" {
		return ext
	}
	return ".bin"
}

// ---------------------------------------------------------------------------
// vectors
// ---------------------------------------------------------------------------

var unsafeID = regexp.MustCompile(`[^A-Za-z0-9_-]`)

// vectorElement: an inline <svg> on the node's box, with the anchors'
// coordinates in local px (no viewBox: 1 unit = 1px, like the canvas).
//
// The in_/out_ handles are OFFSETS RELATIVE to the anchor (see proto): A's
// outgoing control is A+out, B's incoming one is B+in, and a (0,0) handle
// coincides with the anchor = straight segment, with no special branches.
//
// Like the canvas: fill of closed outlines with >= 2 anchors only
// (even-odd, unless `vector.fillRule` in the meta), and for EVERY outline either
// the REAL STROKE -- a node `stroke` with weight > 0, with its own colour/weight
// and caps/joins/dashes from the meta (`stroke.cap|join|miter|dash|dashOffset`,
// nodes imported from SVG) -- or the 1.5px hairline (round caps and joins) in
// the fill colour, which exists only to make a path with no other ink visible
// (`vector.hairline = "0"` turns it off).
func (b *builder) vectorElement(n, eff *opendesignerv1.Node, c bctx) *Element {
	subs := eff.GetVector().GetSubpaths()
	has := false
	for _, sp := range subs {
		if len(sp.GetAnchors()) > 0 {
			has = true
		}
	}
	if !has {
		return nil
	}
	w, h := eff.GetWidth(), eff.GetHeight()
	el := &Element{Tag: "svg"}
	placement(el, n, c)
	el.addStyle("width", px(w))
	el.addStyle("height", px(h))
	el.addStyle("overflow", "visible")
	el.addStyle("max-width", "none")
	rotation(el, eff)
	// Opacity goes on the individual paths and not on the <svg>: the canvas draws
	// fill and stroke ONE AFTER THE OTHER, each with its own alpha, and where
	// they overlap they compose; a group `opacity` would flatten them.
	// The drop-shadow() shadow already has the alpha of the drawn pixels (as in the canvas).
	shadow := ""
	if sh := firstShadow(eff.GetEffects()); sh != nil {
		shadow = dropShadowFilter(sh, 1)
	}
	setFilter(el, shadow, firstBlur(eff.GetEffects()))
	el.addAttr("width", num(w))
	el.addAttr("height", num(h))

	f := resolvedFill(eff.GetFills())
	paint := colorCSS(f.color, 1)
	if f.grad != nil {
		if def, ref := vectorGradient("g-"+unsafeID.ReplaceAllString(c.idPrefix+n.GetId(), "_"), f, w, h); def != nil {
			el.Children = append(el.Children, def)
			paint = ref
		}
	}
	var fillD, strokeD []string
	for _, sp := range subs {
		if len(sp.GetAnchors()) == 0 {
			continue
		}
		d := subpathData(sp)
		strokeD = append(strokeD, d)
		if sp.GetClosed() && len(sp.GetAnchors()) >= 2 {
			fillD = append(fillD, d)
		}
	}
	if len(fillD) > 0 {
		p := &Element{Tag: "path"}
		p.addAttr("d", strings.Join(fillD, " "))
		p.addAttr("fill", paint)
		rule := "evenodd"
		if r := eff.GetMeta()["vector.fillRule"]; r == "nonzero" || r == "evenodd" {
			rule = r
		}
		p.addAttr("fill-rule", rule)
		if eff.GetOpacity() != 1 {
			p.addAttr("opacity", num(eff.GetOpacity()))
		}
		el.Children = append(el.Children, p)
	}
	real := false
	for _, st := range eff.GetStrokes() {
		if st.GetWeight() > 0 {
			real = true
		}
	}
	meta := eff.GetMeta()
	if real {
		for i, st := range eff.GetStrokes() {
			if !(st.GetWeight() > 0) {
				continue
			}
			p := &Element{Tag: "path", StrokePath: true}
			weight := st.GetWeight()
			// A path of its own is always stroked on its line, as on the canvas; the outline of a star or an arc
			// (which `n` still is) has an inside and an outside.
			if align := strokeAlign(st.GetAlign()); n.GetVector() == nil && align != opendesignerv1.StrokeAlign_STROKE_ALIGN_CENTER {
				id := "c-" + unsafeID.ReplaceAllString(c.idPrefix+n.GetId(), "_")
				if i > 0 {
					id += "-" + num(float64(i))
				}
				el.Children = append(el.Children, strokeCut(id, strings.Join(strokeD, " "), align, w, h, weight))
				p.addAttr("clip-path", "url(#"+id+")")
				weight *= 2
			}
			if eff.GetOpacity() != 1 {
				p.addAttr("opacity", num(eff.GetOpacity()))
			}
			p.addAttr("d", strings.Join(strokeD, " "))
			p.addAttr("fill", "none")
			p.addAttr("stroke", colorCSS(toFill(st.GetPaint()).color, 1))
			p.addAttr("stroke-width", num(weight))
			p.addAttr("stroke-linecap", pick(meta["stroke.cap"], "butt", "round", "square"))
			p.addAttr("stroke-linejoin", pick(meta["stroke.join"], "miter", "round", "bevel"))
			if m := meta["stroke.miter"]; m != "" && m != "10" {
				p.addAttr("stroke-miterlimit", m)
			} else if n.GetVector() == nil {
				p.addAttr("stroke-miterlimit", "10") // a browser cuts at 4 and the canvas at 10: a thin star's tips
			}
			if d := meta["stroke.dash"]; d != "" {
				p.addAttr("stroke-dasharray", strings.ReplaceAll(d, ",", " "))
				if o := meta["stroke.dashOffset"]; o != "" && o != "0" {
					p.addAttr("stroke-dashoffset", o)
				}
			}
			el.Children = append(el.Children, p)
		}
		el.Children = append(el.Children, arrowheadElements(eff, eff.GetOpacity())...)
		return oneOpacity(el, firstShadow(eff.GetEffects()) != nil)
	}
	if meta["vector.hairline"] == "0" {
		return oneOpacity(el, firstShadow(eff.GetEffects()) != nil)
	}
	p := &Element{Tag: "path", StrokePath: true}
	if eff.GetOpacity() != 1 {
		p.addAttr("opacity", num(eff.GetOpacity()))
	}
	p.addAttr("d", strings.Join(strokeD, " "))
	p.addAttr("fill", "none")
	p.addAttr("stroke", colorCSS(f.color, 1))
	p.addAttr("stroke-width", "1.5")
	p.addAttr("stroke-linecap", "round")
	p.addAttr("stroke-linejoin", "round")
	el.Children = append(el.Children, p)
	return oneOpacity(el, firstShadow(eff.GetEffects()) != nil)
}

// oneOpacity moves the opacity of a drawing's paths to the drawing when it has more than one or a shadow: it is of the whole
// node (web/src/renderer/opacityGroup.ts), and on each path the fill would show through its own stroke.
func oneOpacity(el *Element, shadow bool) *Element {
	value, with := "", 0
	for _, p := range el.Children {
		if o := p.attr("opacity"); o != "" {
			value, with = o, with+1
		}
	}
	if with == 0 || with == 1 && !shadow {
		return el
	}
	for _, p := range el.Children {
		p.Attrs = slices.DeleteFunc(p.Attrs, func(a Attr) bool { return a.Name == "opacity" })
	}
	el.addStyle("opacity", value)
	return el
}

// notInCode warns about what the canvas draws on a node and the code cannot: the export used to lose it in silence.
func (b *builder) notInCode(n *opendesignerv1.Node) {
	lost := func(what string) {
		msg := fmt.Sprintf("%q: %s", nameOrID(b.doc, n.GetId()), what)
		if b.warnings != nil && !slices.Contains(*b.warnings, msg) {
			b.warn("%s", msg)
		}
	}
	for _, f := range n.GetFills() {
		if f.GetMesh() != nil {
			lost("the mesh gradient is exported as its average colour")
		}
	}
	for _, s := range n.GetStrokes() {
		if !(s.GetWeight() > 0) {
			continue
		}
		switch s.GetPaint().GetKind().(type) {
		case nil, *opendesignerv1.Paint_Solid:
		default:
			lost("the gradient, image or mesh of the stroke is exported as one colour")
		}
		if n.GetVector() != nil && s.GetBrush().GetKind() != opendesignerv1.BrushKind_BRUSH_KIND_NONE {
			lost("the brush is exported as a plain stroke")
		} else if n.GetVector() != nil && len(s.GetWidthProfile()) > 0 {
			lost("the variable width of the stroke is exported as an even one")
		}
	}
	for _, e := range n.GetEffects() {
		switch e.GetKind().(type) {
		case *opendesignerv1.Effect_ProgressiveBlur:
			lost("the progressive blur is not exported")
		case *opendesignerv1.Effect_GradientFeather:
			lost("the gradient feather is not exported")
		case *opendesignerv1.Effect_Noise:
			lost("the noise is not exported")
		case *opendesignerv1.Effect_Texture:
			lost("the texture is not exported")
		case *opendesignerv1.Effect_InnerShadow, *opendesignerv1.Effect_Glass:
			// An inset box-shadow is of a box: a star, an arc or a rectangle with corners of its own is a path. (On a drawn
			// path the canvas has none either.)
			if computedCmds(n) != nil {
				lost("the inner shadow is not exported on a shape that is not a box or an ellipse")
			}
		}
	}
}

// strokeCut: the clip that keeps a stroke of twice the weight inside an outline, or outside it (everything around the
// outline, as far as a pointed corner can reach).
func strokeCut(id, d string, align opendesignerv1.StrokeAlign, w, h, weight float64) *Element {
	if align == opendesignerv1.StrokeAlign_STROKE_ALIGN_OUTSIDE {
		m := weight*10 + 1
		d = "M" + num(-m) + " " + num(-m) + "H" + num(w+m) + "V" + num(h+m) + "H" + num(-m) + "Z " + d
	}
	p := &Element{Tag: "path"}
	p.addAttr("d", d)
	p.addAttr("clip-rule", "evenodd")
	cut := &Element{Tag: "clipPath", Children: []*Element{p}}
	cut.addAttr("id", id)
	return &Element{Tag: "defs", Children: []*Element{cut}}
}

// pick: `v` if it is one of the allowed values, otherwise the default (the first).
func pick(v string, allowed ...string) string {
	for _, a := range allowed {
		if v == a {
			return v
		}
	}
	return allowed[0]
}

// subpathData: the `d` of an outline. A single anchor = zero-length segment
// (with a round cap it is the pen tool's dot).
func subpathData(sp *opendesignerv1.SubPath) string {
	as := sp.GetAnchors()
	var sb strings.Builder
	fmt.Fprintf(&sb, "M%s %s", num(as[0].GetX()), num(as[0].GetY()))
	if len(as) == 1 {
		fmt.Fprintf(&sb, "L%s %s", num(as[0].GetX()), num(as[0].GetY()))
		return sb.String()
	}
	segs := len(as) - 1
	if sp.GetClosed() {
		segs = len(as)
	}
	for i := 0; i < segs; i++ {
		a, bb := as[i], as[(i+1)%len(as)]
		// Without (0,0) handles the controls coincide with the endpoints: the curve
		// is exactly the straight segment.
		if a.GetOutX() == 0 && a.GetOutY() == 0 && bb.GetInX() == 0 && bb.GetInY() == 0 {
			fmt.Fprintf(&sb, "L%s %s", num(bb.GetX()), num(bb.GetY()))
			continue
		}
		fmt.Fprintf(&sb, "C%s %s %s %s %s %s",
			num(a.GetX()+a.GetOutX()), num(a.GetY()+a.GetOutY()),
			num(bb.GetX()+bb.GetInX()), num(bb.GetY()+bb.GetInY()),
			num(bb.GetX()), num(bb.GetY()))
	}
	if sp.GetClosed() {
		sb.WriteString("Z")
	}
	return sb.String()
}

// vectorGradient: <defs> with the gradient in local coordinates (userSpaceOnUse),
// like export/svg.ts::gradientRef.
func vectorGradient(id string, f fill, w, h float64) (*Element, string) {
	g := f.grad
	if f.angular || f.diamond {
		return vectorPattern(id, f, w, h) // SVG has neither: a pattern of wedges / quadrants (gradientsvg.go)
	}
	if len(g.GetStops()) < 2 {
		return nil, ""
	}
	x1, y1 := g.GetX1()*w, g.GetY1()*h
	x2, y2 := g.GetX2()*w, g.GetY2()*h
	length := math.Hypot(x2-x1, y2-y1)
	if !(length > 0) {
		return nil, ""
	}
	gr := &Element{Tag: "linearGradient"}
	gr.addAttr("id", id)
	if f.radial {
		gr.Tag = "radialGradient"
		gr.addAttr("cx", num(x1))
		gr.addAttr("cy", num(y1))
		gr.addAttr("r", num(length))
	} else {
		gr.addAttr("x1", num(x1))
		gr.addAttr("y1", num(y1))
		gr.addAttr("x2", num(x2))
		gr.addAttr("y2", num(y2))
	}
	gr.addAttr("gradientUnits", "userSpaceOnUse")
	for _, st := range g.GetStops() {
		s := &Element{Tag: "stop"}
		s.addAttr("offset", num(math.Min(1, math.Max(0, st.GetPosition()))))
		s.addAttr("stop-color", colorCSS(st.GetColor(), 1))
		gr.Children = append(gr.Children, s)
	}
	defs := &Element{Tag: "defs", Children: []*Element{gr}}
	return defs, "url(#" + id + ")"
}

// fontExt recognises a font container from its magic bytes (the same list the
// asset store accepts) and returns its file extension and CSS format() name.
func fontExt(b []byte) (ext, format string) {
	switch {
	case len(b) >= 4 && string(b[:4]) == "wOF2":
		return ".woff2", "woff2"
	case len(b) >= 4 && string(b[:4]) == "wOFF":
		return ".woff", "woff"
	case len(b) >= 4 && string(b[:4]) == "OTTO":
		return ".otf", "opentype"
	case len(b) >= 4 && (string(b[:4]) == "\x00\x01\x00\x00" || string(b[:4]) == "true"):
		return ".ttf", "truetype"
	}
	return "", ""
}

// fontFaceCSS writes one @font-face per font of the document and copies the files
// next to the images, so a text whose family is an uploaded font draws with it in
// the exported code. A font whose file cannot be read is skipped with a warning:
// the text falls back to the next family of its stack.
func (b *builder) fontFaceCSS() string {
	if len(b.doc.GetFonts()) == 0 {
		return ""
	}
	ids := make([]string, 0, len(b.doc.GetFonts()))
	for id := range b.doc.GetFonts() {
		ids = append(ids, id)
	}
	sort.Slice(ids, func(i, j int) bool {
		a, c := b.doc.GetFonts()[ids[i]], b.doc.GetFonts()[ids[j]]
		if a.GetFamily() != c.GetFamily() {
			return a.GetFamily() < c.GetFamily()
		}
		if a.GetWeight() != c.GetWeight() {
			return a.GetWeight() < c.GetWeight()
		}
		return a.GetStyle() < c.GetStyle()
	})
	var sb strings.Builder
	for _, id := range ids {
		f := b.doc.GetFonts()[id]
		if b.assets == nil {
			b.warn("font %q: no asset source, the text falls back to another font", f.GetFamily())
			continue
		}
		data, err := b.assets.Asset(f.GetAssetHash())
		ext, format := fontExt(data)
		if err != nil || ext == "" {
			b.warn("font %q (%s) not found, the text falls back to another font", f.GetFamily(), shortHash(f.GetAssetHash()))
			continue
		}
		name := f.GetAssetHash() + ext
		b.files[b.fileDir+name] = data
		// The family is validated by the document (letters, digits, space, _ . -), so it is safe to quote.
		fmt.Fprintf(&sb, "@font-face {\n  font-family: \"%s\";\n  src: url(%s%s) format(\"%s\");\n  font-weight: %s;\n  font-style: %s;\n  font-display: swap;\n}\n",
			f.GetFamily(), b.urlPrefix, name, format, f.GetWeight(), f.GetStyle())
	}
	return sb.String()
}

// isMaskShape: the shapes with an outline, the only ones that can mask.
func isMaskShape(n *opendesignerv1.Node) bool {
	switch n.GetShape().(type) {
	case *opendesignerv1.Node_Rect, *opendesignerv1.Node_Ellipse, *opendesignerv1.Node_Frame, *opendesignerv1.Node_Vector,
		*opendesignerv1.Node_Polygon, *opendesignerv1.Node_Star:
		return true
	}
	return false
}
