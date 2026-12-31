package codegen_test

import (
	"strings"
	"testing"

	opendesignerv1 "github.com/bernardoforcillo/opendesigner/gen/opendesigner/v1"
	"github.com/bernardoforcillo/opendesigner/internal/codegen"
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
