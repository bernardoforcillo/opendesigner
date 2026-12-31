package codegen_test

import (
	"strings"
	"testing"

	opendesignerv1 "github.com/bernardoforcillo/opendesigner/gen/opendesigner/v1"
	"github.com/bernardoforcillo/opendesigner/internal/codegen"
	"github.com/bernardoforcillo/opendesigner/internal/codegen/samples"
)

func TestWhatAHiddenLayerHoldsIsNotInTheCode(t *testing.T) {
	doc := richDoc("Only a draft", nil, nil)
	doc.Layers = []*opendesignerv1.Layer{{Id: "l", Name: "Drafts"}}
	doc.Nodes["t"].LayerId = "l"
	targets := []codegen.Target{codegen.TargetHTML, codegen.TargetReact, codegen.TargetLeptos, codegen.TargetSwiftUI, codegen.TargetCompose}
	written := func(target codegen.Target) bool {
		for _, f := range gen(t, doc, target, nil).Files {
			if strings.Contains(string(f.Content), "Only a draft") {
				return true
			}
		}
		return false
	}
	for _, target := range targets {
		if !written(target) {
			t.Errorf("%s: a text on a layer that is seen is missing", target)
		}
	}
	doc.Layers[0].Hidden = true
	for _, target := range targets {
		if written(target) {
			t.Errorf("%s: the text of a hidden layer is in the code", target)
		}
	}
	if !doc.Nodes["t"].GetVisible() {
		t.Error("the document itself was changed")
	}
}

// The test of a button that is not in the code must look for what the code puts in its place.
func TestThePlaywrightTestOfAHiddenButtonClicksItsStandIn(t *testing.T) {
	files := func(change func(*opendesignerv1.Document, *opendesignerv1.Node)) (app, spec string) {
		doc := samples.Shop()
		btn := doc.Nodes["loginBtn"]
		btn.Meta = map[string]string{"test.id": "sign-in"}
		for _, tr := range doc.Transitions {
			if tr.ElementId == "loginBtn" {
				tr.Label = "Enter now"
			}
		}
		change(doc, btn)
		for _, f := range gen(t, doc, codegen.TargetReact, nil).Files {
			if strings.HasSuffix(f.Path, ".spec.ts") {
				spec += string(f.Content)
			} else {
				app += string(f.Content)
			}
		}
		return app, spec
	}
	bound := func(visible, value bool) func(*opendesignerv1.Document, *opendesignerv1.Node) {
		return func(d *opendesignerv1.Document, n *opendesignerv1.Node) {
			d.Collections = map[string]*opendesignerv1.VariableCollection{"k": {Id: "k", Name: "K", Modes: []*opendesignerv1.VariableMode{{Id: "m", Name: "M"}}}}
			d.Variables = map[string]*opendesignerv1.Variable{"v": {Id: "v", CollectionId: "k", Name: "open", Type: opendesignerv1.VariableType_VARIABLE_TYPE_BOOLEAN, Values: map[string]*opendesignerv1.VariableValue{
				"m": {Kind: &opendesignerv1.VariableValue_Boolean{Boolean: value}},
			}}}
			n.Visible, n.Bindings = visible, map[string]string{"visible": "v"}
		}
	}
	for name, show := range map[string]func(*opendesignerv1.Document, *opendesignerv1.Node){
		"by itself":     func(*opendesignerv1.Document, *opendesignerv1.Node) {},
		"by a variable": bound(false, true),
	} {
		app, spec := files(show)
		if !strings.Contains(spec, `getByTestId("sign-in").click()`) || !strings.Contains(app, `data-testid="sign-in"`) {
			t.Errorf("%s: a button that is seen is found by its test id", name)
		}
	}
	for name, hide := range map[string]func(*opendesignerv1.Document, *opendesignerv1.Node){
		"by itself": func(_ *opendesignerv1.Document, n *opendesignerv1.Node) { n.Visible = false },
		"with its layer": func(d *opendesignerv1.Document, n *opendesignerv1.Node) {
			d.Layers = []*opendesignerv1.Layer{{Id: "l", Name: "Drafts", Hidden: true}}
			n.LayerId = "l"
		},
	} {
		app, spec := files(hide)
		if strings.Contains(spec, "sign-in") || !strings.Contains(spec, `getByRole('button', { name: "Enter now" }).click()`) {
			t.Errorf("%s: the test looks for a button that is not there", name)
		}
		if !strings.Contains(app, ">Enter now</button>") {
			t.Errorf("%s: the code has no button in its place", name)
		}
	}
}
