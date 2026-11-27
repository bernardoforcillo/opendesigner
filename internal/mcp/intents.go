package mcp

import (
	"context"
	"fmt"

	"connectrpc.com/connect"
	opendesignerv1 "github.com/bernardoforcillo/opendesigner/gen/opendesigner/v1"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// THE INTENT INBOX. A person types a request in the editor's command palette. The editor has no model, so the
// request waits on the server (internal/server/intents.go) for this agent: next_intent takes the oldest one,
// the agent does the work with the ordinary tools, and finish_intent closes it with a short account that the
// person reads in the palette. An agent that loops on next_intent with waitSeconds is "driven" from the editor.

type NextIntentInput struct {
	WaitSeconds uint32 `json:"waitSeconds,omitempty" jsonschema:"how long to wait for a request to arrive when none is waiting, 0..55 (default 0: answer at once). Call again after it times out to keep listening"`
}

type NextIntentOutput struct {
	None    bool   `json:"none" jsonschema:"true when no request was waiting (nothing else is set)"`
	Id      string `json:"id,omitempty" jsonschema:"pass it to finish_intent"`
	Request string `json:"request,omitempty" jsonschema:"the person's own words"`
	Context string `json:"context,omitempty" jsonschema:"what they were looking at (selection, page, design kit) and how to work; follow it"`
	Next    string `json:"next,omitempty"`
}

// NextIntent takes the oldest request the person made in the editor.
func (s *Session) NextIntent(ctx context.Context, in NextIntentInput) (NextIntentOutput, error) {
	r, err := s.client.ClaimIntent(ctx, connect.NewRequest(&opendesignerv1.ClaimIntentRequest{DocId: s.docID, WaitSeconds: in.WaitSeconds, ClientId: s.clientID}))
	if err != nil {
		return NextIntentOutput{}, fmt.Errorf("next_intent: %w", err)
	}
	it := r.Msg.GetIntent()
	if r.Msg.GetNoneAvailable() || it == nil {
		return NextIntentOutput{None: true}, nil
	}
	return NextIntentOutput{
		Id: it.GetId(), Request: it.GetText(), Context: it.GetContext(),
		Next: "Do the request with the editing tools, then call finish_intent with this id and a short account of what you changed. If you cannot do it, finish it as failed and say why.",
	}, nil
}

type FinishIntentInput struct {
	Id      string `json:"id" jsonschema:"the id next_intent gave"`
	Status  string `json:"status,omitempty" jsonschema:"done (default) | failed"`
	Summary string `json:"summary" jsonschema:"what you changed, by node name, or why you could not; the person reads it. Keep it to a few sentences"`
}

type FinishIntentOutput struct {
	Id     string `json:"id"`
	Status string `json:"status"`
}

// FinishIntent closes a request next_intent gave.
func (s *Session) FinishIntent(ctx context.Context, in FinishIntentInput) (FinishIntentOutput, error) {
	status := in.Status
	if status == "" {
		status = "done"
	}
	r, err := s.client.FinishIntent(ctx, connect.NewRequest(&opendesignerv1.FinishIntentRequest{DocId: s.docID, Id: in.Id, Status: status, Summary: in.Summary}))
	if err != nil {
		return FinishIntentOutput{}, fmt.Errorf("finish_intent: %w", err)
	}
	return FinishIntentOutput{Id: r.Msg.GetIntent().GetId(), Status: r.Msg.GetIntent().GetStatus()}, nil
}

func registerIntentTools(srv *mcp.Server, s *Session) {
	addTool(srv, "next_intent", "Take the oldest request a person typed in the editor's command palette (\"Ask the agent\"). Returns its text and the context the editor built (selection, page, design kit). With waitSeconds it waits for one to arrive, so call it in a loop to stay available. Every request you take must be closed with finish_intent. The person can cancel a request while you work: finish_intent then says so, and you stop.", s.NextIntent)
	addTool(srv, "finish_intent", "Close a request taken with next_intent: status done (default) or failed, and a short summary of what you changed (by node name) or why you could not. The person sees the summary in the palette.", s.FinishIntent)
}
