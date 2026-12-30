package mcp

import (
	"context"
	"fmt"

	"connectrpc.com/connect"
	opendesignerv1 "github.com/bernardoforcillo/opendesigner/gen/opendesigner/v1"
	"github.com/bernardoforcillo/opendesigner/internal/codegen"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// export_code: the design as code. Generation is done by the server (the
// ExportCode RPC, the same as `opendesigner export`: same snapshot, same
// assets); here the files are written into the agent's directory.

type ExportCodeInput struct {
	OutDir string `json:"outDir" jsonschema:"destination directory (created if missing); must be empty unless force"`
	Target string `json:"target,omitempty" jsonschema:"react (default: Vite + React + TypeScript + Tailwind v4 + Playwright tests of the flows), html (one file per screen), swiftui (Swift views for an iOS/macOS app) or compose (Kotlin composables for an Android app) or leptos (a Leptos / Rust app built with Trunk: view! macros, components with props, leptos_router routes, the same Playwright tests)"`
	FlowId string `json:"flowId,omitempty" jsonschema:"wire and test a single flow (see list_flows); empty = all"`
	Force  bool   `json:"force,omitempty" jsonschema:"allow a non-empty directory, overwriting the generated files"`
}

type ExportCodeOutput struct {
	OutDir   string   `json:"outDir"`
	Target   string   `json:"target"`
	Files    []string `json:"files" jsonschema:"paths written, relative to outDir"`
	Warnings []string `json:"warnings,omitempty" jsonschema:"approximations and omissions (missing assets, transitions to non-exported nodes)"`
}

// ExportCode asks the server for the project and writes it into OutDir.
func (s *Session) ExportCode(ctx context.Context, in ExportCodeInput) (ExportCodeOutput, error) {
	if in.OutDir == "" {
		return ExportCodeOutput{}, fmt.Errorf("export_code: outDir is required")
	}
	target := in.Target
	if target == "" {
		target = string(codegen.TargetReact)
	}
	resp, err := s.client.ExportCode(ctx, connect.NewRequest(&opendesignerv1.ExportCodeRequest{DocId: s.docID, Target: target, FlowId: in.FlowId}))
	if err != nil {
		return ExportCodeOutput{}, fmt.Errorf("export_code: %w", err)
	}
	out := &codegen.Output{Warnings: resp.Msg.GetWarnings()}
	for _, f := range resp.Msg.GetFiles() {
		out.Files = append(out.Files, codegen.File{Path: f.GetPath(), Content: f.GetContent()})
	}
	written, err := codegen.WriteFiles(out, in.OutDir, in.Force)
	if err != nil {
		return ExportCodeOutput{}, fmt.Errorf("export_code: %w", err)
	}
	return ExportCodeOutput{OutDir: in.OutDir, Target: target, Files: written, Warnings: out.Warnings}, nil
}

// codeConventions is the manual the agent needs at hand to use export_code
// and to write a design that exports well.
const codeConventions = " How the design maps to code: every top-level FRAME of a page is a screen (component masters are not; with no such frame, every page that has a size is one); the screen's name becomes the component/file (PascalCase; meta code.component overrides it) and its route is meta code.route (else '/' + slug of the name; the flow's start screen is also mounted at '/'). " +
	"Auto-layout frames become flexbox (direction, spacing -> gap, padding, main/cross align -> justify-content/align-items, hug -> fit-content); every other container positions children absolutely at their x/y. " +
	"Rendering follows what the editor canvas draws: only the FIRST fill (default grey for shapes, a frame without fill is transparent), strokes inside/center/outside, the first drop shadow and first layer blur, opacity per node (not inherited by children), rotation about the node centre, clipsContent -> overflow hidden, text with Inter/16/400/line-height 1.2 defaults, images copied to assets, vectors as inline SVG, component instances inlined with their overrides, hidden nodes skipped. " +
	"Flows: for every transition the element (elementId) inside fromId becomes clickable (onClick -> navigate to the destination route, role=button, aria-label = the transition label, data-testid from meta test.id); transitions without an element become a visually hidden button named by the label. " +
	"Set meta test.id / test.text on trigger elements and code.route on screens (set_node_meta) before exporting so the generated Playwright tests (tests/flows.spec.ts) find them. Screens have a fixed size (no responsive layout). " +
	"Animation clips (list_clips, animate_node) are exported too: react uses Motion (motion/react variants: enter -> animate on mount, hover -> whileHover, tap -> whileTap, loop -> repeat Infinity, manual -> a named variant), html uses CSS @keyframes; x/y/rotation become deltas from the node position, draw animates a vector path (pathLength)."

func registerCodegenTools(srv *mcp.Server, s *Session) {
	addTool(srv, "export_code", "Export the design as a working project and write it to outDir. target react (default) = Vite + React + TypeScript + Tailwind v4 + react-router-dom, with Playwright tests generated from the flows; target html = one self-contained HTML file per screen; target swiftui = SwiftUI views (screens, components with parameters, a NavigationStack router) and target compose = Jetpack Compose composables (screens, components with parameters, a NavHost), both written from the same layout/fill/stroke/shadow mapping with flows wired as router.go / onNavigate and no animations; target leptos = a Leptos (Rust, client-side) project built with Trunk: screens and components are #[component]s whose view! macros carry the same inline CSS as the html target, routes are leptos_router, flows use use_navigate and the Playwright tests are the react target's (no animations). Returns the files written and any warnings. Then (react): cd outDir && npm install && npm run dev, and npx playwright test; (leptos): trunk serve."+codeConventions, s.ExportCode)
}
