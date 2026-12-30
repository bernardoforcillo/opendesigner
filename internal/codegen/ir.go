package codegen

import opendesignerv1 "github.com/bernardoforcillo/opendesigner/gen/opendesigner/v1"

// IR -- the intermediate representation between the document and the code
// renderers.
//
// The document (trees of Nodes with coordinates relative to the parent) is
// translated ONCE into a tree of Elements: tag, attributes, CSS properties IN
// ORDER, text and children. The two renderers (html.go: CSS in a <style>,
// react.go: Tailwind classes) read the SAME tree, so CSS and Tailwind cannot
// diverge: the only thing that changes is the syntax used to write a Prop.
//
// Properties live in a LIST rather than a map for two reasons: the emission
// order is part of the output (golden files, readable diffs) and some
// properties are read in pairs (position/left/top).

// Prop is a CSS property: name and value already in their final form ("12px",
// "#fff", "rotate(30deg)").
type Prop struct{ Name, Value string }

// Attr is a tag attribute (HTML or SVG). The name is the HTML/SVG one
// (kebab-case): the React renderer converts it to camelCase where needed.
type Attr struct{ Name, Value string }

// Trigger is the wiring of a flow transition onto an element (or onto the
// screen, if the transition has no element).
type Trigger struct {
	TransitionID string
	FlowID       string
	Label        string
	Kind         string // click | submit | auto | key | back | free text
	Guard        string
	Effect       string
	// Order: position in the hotspot's if / else if / else chain (0 = not in one).
	Order int
	// Dest is the destination screen (nil if the destination is not among the
	// generated screens: the link stays a comment).
	Dest *Screen
}

// Element is a node of the IR tree.
// GridCell is an Element's place in its grid parent: 0-based column and row, the spans, and the
// position and size the core computed (the last-resort absolute fallback of the SwiftUI export).
type GridCell struct {
	Col, Row, ColSpan, RowSpan int
	X, Y, W, H                 float64
}

type Element struct {
	Tag   string
	Attrs []Attr
	Style []Prop
	// Text is the element's text content (only for text nodes): the renderer
	// quotes/escapes it according to the target. HasText distinguishes "empty
	// text" from "no text".
	Text     string
	HasText  bool
	Children []*Element
	// Rich: the children are the FORMATTED form of Text (richtext.go). The web targets write them instead of
	// it; the native ones, which draw a text as one piece, write Text.
	Rich bool
	// Inline: the children are a paragraph's words (spans and bare text) and go on one line, because
	// the whitespace between them would be drawn.
	Inline bool

	// Link: the web address this element leads to (links.go), "" for the majority.
	Link string

	// Design <-> code traceability.
	NodeID   string
	NodeName string
	Meta     map[string]string

	// Notes: the developer annotations attached to the node, and for a screen its
	// ready-for-dev mark, as comment lines (devnotes.go). Empty for the majority.
	Notes []string

	// Triggers: transitions fired by THIS element (click). Empty for the
	// majority.
	Triggers []Trigger
	// NavTriggers: screen transitions with no element (or with several
	// transitions on the same element): the root renders them as visually hidden
	// buttons in a transparent <nav>.
	NavTriggers []Trigger
	// KeyTriggers: transitions with a "key" trigger (Label = the key).
	KeyTriggers []Trigger

	// Anim: the animations of the clips that touch this element (animation.go).
	// nil for the majority.
	Anim *ElemAnim
	// StrokePath: the <path> of a vector's stroke (the one `draw` animates),
	// distinct from the fill path.
	StrokePath bool

	// Cell: the resolved grid cell of an in-flow child of a GRID auto layout (nil elsewhere). The CSS
	// leaves auto-placement to the browser; the native targets need it spelled out (native_grid.go).
	Cell *GridCell

	// Use: this element is an INSTANCE of a component that exports as a React
	// component. The React target renders it as `<Button size="L" />` inside this
	// element instead of its inline Children (which stay filled for the HTML target).
	Use *ComponentUse

	// ShowIf / TextProp: inside a React component, this element is shown only when
	// the component property of that NAME is true (ShowIf), or its text is that
	// property's value (TextProp). Empty everywhere else.
	ShowIf   string
	TextProp string
	// Dyn: inline style entries driven by a component prop (a number attribute).
	Dyn []DynStyle
	// NativeBG: a single-string CSS gradient the native targets read instead of
	// background-image, where that one is a layered gradient they cannot parse back (the
	// diamond: four quadrant layers in html/react, a radial approximation here).
	NativeBG string
	// NativeText: the declarations of a text the web targets write another way (the letter spacing of a text drawn
	// with a scale, a line that sits on the pieces); the native targets read these first.
	NativeText []Prop
	// SwapProp: this nested instance is replaceable through the prop of that
	// property name; it (or its Use) is the default content.
	SwapProp string
}

// Screen is an exported screen: a top-level frame (or a node referenced by a
// flow) with its IR tree.
type Screen struct {
	NodeID string
	// Name is the component name (PascalCase, deduplicated).
	Name string
	// Slug is the file name for the html target (kebab-case, deduplicated).
	Slug string
	// Route is the app route (meta code.route or "/" + slug).
	Route string
	// File is the path of the generated file, relative to the output root.
	File string

	Width, Height float64
	Root          *Element
}

// DynStyle: a React inline style (camelCase `Style`) whose value is the prop `Prop`.
type DynStyle struct{ Style, Prop string }

// ComponentUse identifies the component an instance shows.
type ComponentUse struct {
	// UnitKey is the key of the React component (the set id, or "c:<id>").
	UnitKey string
	// ComponentID is the member the instance resolves to; Inst carries its choices.
	ComponentID string
	Inst        *opendesignerv1.InstanceNode
}

func (e *Element) addStyle(name, value string) {
	e.Style = append(e.Style, Prop{name, value})
}

// delStyle removes every declaration of `name`.
func (e *Element) delStyle(name string) {
	kept := e.Style[:0:0]
	for _, p := range e.Style {
		if p.Name != name {
			kept = append(kept, p)
		}
	}
	e.Style = kept
}

func (e *Element) addAttr(name, value string) {
	e.Attrs = append(e.Attrs, Attr{name, value})
}

// attr returns the value of an attribute ("" if missing).
func (e *Element) attr(name string) string {
	for _, a := range e.Attrs {
		if a.Name == name {
			return a.Value
		}
	}
	return ""
}

// style returns the value of a CSS property ("" if missing).
func (e *Element) style(name string) string {
	for _, p := range e.Style {
		if p.Name == name {
			return p.Value
		}
	}
	return ""
}

// walk visits the element and its descendants in pre-order.
func (e *Element) walk(fn func(*Element)) {
	fn(e)
	for _, c := range e.Children {
		c.walk(fn)
	}
}
