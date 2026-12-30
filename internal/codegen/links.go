package codegen

import (
	"net/url"
	"regexp"
	"strings"
	"unicode"

	opendesignerv1 "github.com/bernardoforcillo/opendesigner/gen/opendesigner/v1"
)

// What the document says about a node for those who do not see it drawn: the alternative text of a picture
// (`alt`) and the address it leads to (`link.url`). The PDF and EPUB exports read the same two properties.
const (
	metaAlt  = "alt"
	metaLink = "link.url"
)

var imageFileName = regexp.MustCompile(`(?i)\.(png|jpe?g|gif|webp|svg)$`)

// altOf is the alternative text of an image: the one written for it ("" = decorative), else the layer's name,
// unless that is a bare file name, which says nothing to a listener.
func altOf(n *opendesignerv1.Node) string {
	if alt, ok := n.GetMeta()[metaAlt]; ok {
		return alt
	}
	if imageFileName.MatchString(n.GetName()) {
		return ""
	}
	return n.GetName()
}

// webLink is the node's address when it is one a page may open: a document comes from anyone, and a
// `javascript:` address would run in the exported page.
func webLink(n *opendesignerv1.Node) string {
	raw := strings.TrimSpace(n.GetMeta()[metaLink])
	if raw == "" || strings.ContainsFunc(raw, func(r rune) bool { return unicode.IsSpace(r) || unicode.IsControl(r) }) {
		return ""
	}
	u, err := url.Parse(raw)
	if err != nil {
		return ""
	}
	switch u.Scheme {
	case "http", "https":
		if u.Host == "" {
			return ""
		}
	case "mailto", "tel":
	default:
		return ""
	}
	return raw
}

// settleLinks leaves in the tree of a screen (or of a shared component) the links it can hold: one cannot contain
// another, nor an element that fires a transition, and the outermost wins. It looks at the exported tree and not at
// the document, because an instance shows a master that lives elsewhere. An instance inside a link cannot call a
// shared component that has links of its own: it is written out in full. Tells whether it took any link off.
func settleLinks(e *Element, inside bool) bool {
	took := false
	if e.Link != "" && (inside || fires(e)) {
		e.Link, took = "", true
	}
	inside = inside || e.Link != "" || len(e.Triggers) > 0
	if e.Use != nil && inside {
		for _, k := range e.Children {
			settleLinks(k, false) // as the component has them
		}
	}
	lost := false
	for _, k := range e.Children {
		lost = settleLinks(k, inside) || lost
	}
	if lost && inside {
		e.Use = nil
	}
	return took || lost
}

// fires: `e` or something in it fires a transition.
func fires(e *Element) bool {
	yes := false
	e.walk(func(x *Element) { yes = yes || len(x.Triggers) > 0 })
	return yes
}

// linked is the element as the web targets write it: with an address, it is an <a>. A picture is wrapped in one,
// a heading holds one, so that it stays a heading.
func linked(e *Element) *Element {
	if e.Link == "" {
		return e
	}
	out := *e
	out.Link = ""
	href := Attr{"href", e.Link}
	plain := []Prop{{"color", "inherit"}, {"text-decoration", "inherit"}}
	switch {
	case e.Tag == "div" || e.Tag == "p" || e.Tag == "span":
		out.Tag = "a"
		out.Attrs = append(append([]Attr(nil), e.Attrs...), href)
		out.Style = append([]Prop(nil), e.Style...)
		for _, p := range []Prop{{"display", "block"}, {"text-decoration", "none"}, {"color", "inherit"}} {
			if !hasProp(out.Style, p.Name) {
				out.Style = append(out.Style, p)
			}
		}
		return &out
	case e.HasText && len(e.Children) == 0 && e.TextProp == "":
		out.Rich, out.Inline = true, true
		out.Children = []*Element{{Tag: "a", Attrs: []Attr{href}, Style: plain, Text: e.Text, HasText: true}}
		return &out
	}
	return wrapInLink(&out, href)
}

// wrapInLink puts `e` (a picture, a drawing) inside an <a> that stands in its place: the link takes the position
// and the size, and `e` fills it. An <a> with `display: contents` would be simpler, and the keyboard cannot reach
// it. It is kept where the box is moved by something else: an animation, a component's number property.
func wrapInLink(e *Element, attrs ...Attr) *Element {
	in := *e
	if e.Anim != nil || len(e.Dyn) > 0 {
		return &Element{Tag: "a", Attrs: attrs, Style: []Prop{{"display", "contents"}}, Children: []*Element{&in}}
	}
	a := &Element{Tag: "a", Attrs: attrs, Style: []Prop{{"display", "block"}}, Children: []*Element{&in}}
	in.Style = nil
	for _, p := range e.Style {
		switch p.Name {
		case "position", "left", "top", "right", "bottom", "flex", "flex-grow", "flex-shrink", "flex-basis", "align-self",
			"grid-column", "grid-row", "justify-self", "min-width", "min-height", "margin":
			a.Style = append(a.Style, p)
		case "width", "height":
			a.Style = append(a.Style, p)
			in.Style = append(in.Style, Prop{p.Name, "100%"})
		default:
			in.Style = append(in.Style, p)
		}
	}
	return a
}
