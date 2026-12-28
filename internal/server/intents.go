package server

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"connectrpc.com/connect"
	opendesignerv1 "github.com/bernardoforcillo/opendesigner/gen/opendesigner/v1"
	"github.com/google/uuid"
	"google.golang.org/protobuf/proto"
)

// INTENTS. A person types a request in the command palette; the editor has no model, so the request waits here for
// the agent connected over MCP. The editor posts it (PostIntent) and watches the list (WatchIntents); the agent
// takes the oldest pending one (ClaimIntent), edits the document with the ordinary tools and closes it
// (FinishIntent) with a short account. Intents are requests in flight, not document content: they live in memory
// beside the document's hub, are not undoable and do not outlive the server.

const (
	maxIntentText     = 2000
	maxIntentContext  = 32 << 10
	maxIntentSummary  = 4000
	maxPendingIntents = 10
	intentsKept       = 20
	maxClaimWait      = 55 * time.Second
)

const (
	intentPending   = "pending"
	intentWorking   = "working"
	intentDone      = "done"
	intentFailed    = "failed"
	intentCancelled = "cancelled"
)

type intentRoom struct {
	mu      sync.Mutex
	list    []*opendesignerv1.Intent
	changed chan struct{} // closed and replaced on every change: whoever waits on the current one wakes up
}

func newIntentRoom() *intentRoom { return &intentRoom{changed: make(chan struct{})} }

func nowMs() int64 { return time.Now().UnixMilli() }

// notify wakes the watchers and the claimers that wait; the caller holds mu.
func (r *intentRoom) notify() {
	close(r.changed)
	r.changed = make(chan struct{})
}

// find returns the intent with that id; the caller holds mu.
func (r *intentRoom) find(id string) *opendesignerv1.Intent {
	for _, it := range r.list {
		if it.GetId() == id {
			return it
		}
	}
	return nil
}

// snapshot is a copy of the list and the channel that closes on the next change.
func (r *intentRoom) snapshot() ([]*opendesignerv1.Intent, <-chan struct{}) {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]*opendesignerv1.Intent, len(r.list))
	for i, it := range r.list {
		out[i] = proto.Clone(it).(*opendesignerv1.Intent)
	}
	return out, r.changed
}

func (r *intentRoom) post(text, ctxText string) (*opendesignerv1.Intent, error) {
	text = strings.TrimSpace(text)
	if text == "" {
		return nil, errors.New("the request is empty")
	}
	if len(text) > maxIntentText {
		return nil, fmt.Errorf("the request is longer than %d characters", maxIntentText)
	}
	if len(ctxText) > maxIntentContext {
		return nil, errors.New("the context is too large")
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	pending := 0
	for _, it := range r.list {
		if it.GetStatus() == intentPending {
			pending++
		}
	}
	if pending >= maxPendingIntents {
		return nil, fmt.Errorf("%d requests are already waiting for the agent: cancel one or wait", pending)
	}
	now := nowMs()
	it := &opendesignerv1.Intent{Id: uuid.NewString(), Text: text, Context: ctxText, Status: intentPending, CreatedMs: now, UpdatedMs: now}
	r.list = append(r.list, it)
	// Keep the last few: drop the oldest closed ones, never one that is still open.
	for len(r.list) > intentsKept {
		dropped := false
		for i, x := range r.list {
			if s := x.GetStatus(); s != intentPending && s != intentWorking {
				r.list = append(r.list[:i], r.list[i+1:]...)
				dropped = true
				break
			}
		}
		if !dropped {
			break
		}
	}
	r.notify()
	return proto.Clone(it).(*opendesignerv1.Intent), nil
}

func (r *intentRoom) cancel(id string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	it := r.find(id)
	if it == nil {
		return errors.New("no such request")
	}
	if s := it.GetStatus(); s != intentPending && s != intentWorking {
		return fmt.Errorf("the request is already %s", s)
	}
	it.Status, it.UpdatedMs = intentCancelled, nowMs()
	r.notify()
	return nil
}

// tryClaim marks the named intent (or the oldest pending one) as working; nil when there is none.
func (r *intentRoom) tryClaim(id, clientID string) (*opendesignerv1.Intent, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var it *opendesignerv1.Intent
	if id != "" {
		if it = r.find(id); it == nil {
			return nil, errors.New("no such request")
		}
		if it.GetStatus() != intentPending {
			return nil, fmt.Errorf("the request is %s, not pending", it.GetStatus())
		}
	} else {
		for _, x := range r.list {
			if x.GetStatus() == intentPending {
				it = x
				break
			}
		}
	}
	if it == nil {
		return nil, nil
	}
	it.Status, it.ClaimedBy, it.UpdatedMs = intentWorking, clientID, nowMs()
	r.notify()
	return proto.Clone(it).(*opendesignerv1.Intent), nil
}

func (r *intentRoom) finish(id, status, summary string) (*opendesignerv1.Intent, error) {
	if status != intentDone && status != intentFailed {
		return nil, errors.New(`status must be "done" or "failed"`)
	}
	if len(summary) > maxIntentSummary {
		summary = summary[:maxIntentSummary]
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	it := r.find(id)
	if it == nil {
		return nil, errors.New("no such request")
	}
	if it.GetStatus() != intentWorking {
		// A request the person cancelled while the agent worked ends up here: the agent is told, nothing is revived.
		return nil, fmt.Errorf("the request is %s, not working", it.GetStatus())
	}
	it.Status, it.Summary, it.UpdatedMs = status, strings.TrimSpace(summary), nowMs()
	r.notify()
	return proto.Clone(it).(*opendesignerv1.Intent), nil
}

// PostIntent: a person's request for the agent.
func (s *DocumentService) PostIntent(_ context.Context, req *connect.Request[opendesignerv1.PostIntentRequest]) (*connect.Response[opendesignerv1.PostIntentResponse], error) {
	h, err := s.m.HubFor(req.Msg.GetDocId())
	if err != nil {
		return nil, connect.NewError(connect.CodeNotFound, err)
	}
	it, err := h.intents.post(req.Msg.GetText(), req.Msg.GetContext())
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, fmt.Errorf("post_intent: %w", err))
	}
	return connect.NewResponse(&opendesignerv1.PostIntentResponse{Intent: it}), nil
}

// CancelIntent: the person withdraws a request, waiting or being worked on.
func (s *DocumentService) CancelIntent(_ context.Context, req *connect.Request[opendesignerv1.CancelIntentRequest]) (*connect.Response[opendesignerv1.CancelIntentResponse], error) {
	h, err := s.m.HubFor(req.Msg.GetDocId())
	if err != nil {
		return nil, connect.NewError(connect.CodeNotFound, err)
	}
	if err := h.intents.cancel(req.Msg.GetId()); err != nil {
		return nil, connect.NewError(connect.CodeFailedPrecondition, fmt.Errorf("cancel_intent: %w", err))
	}
	return connect.NewResponse(&opendesignerv1.CancelIntentResponse{}), nil
}

// WatchIntents: the whole list now and again after every change, until the caller leaves.
func (s *DocumentService) WatchIntents(ctx context.Context, req *connect.Request[opendesignerv1.WatchIntentsRequest], stream *connect.ServerStream[opendesignerv1.IntentList]) error {
	h, err := s.m.HubFor(req.Msg.GetDocId())
	if err != nil {
		return connect.NewError(connect.CodeNotFound, err)
	}
	// As for Subscribe: the requests made to the agent stop reaching a revoked link.
	lost := s.accessLost(ctx, req.Msg.GetDocId())
	recheck := time.NewTicker(accessRecheck)
	defer recheck.Stop()
	for {
		if err := lost(); err != nil {
			return err
		}
		list, changed := h.intents.snapshot()
		if err := stream.Send(&opendesignerv1.IntentList{Intents: list}); err != nil {
			return err
		}
	wait:
		for {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-recheck.C:
				if err := lost(); err != nil {
					return err
				}
			case <-changed:
				break wait
			}
		}
	}
}

// ClaimIntent: the agent takes the oldest pending request, waiting up to wait_seconds for one to arrive.
func (s *DocumentService) ClaimIntent(ctx context.Context, req *connect.Request[opendesignerv1.ClaimIntentRequest]) (*connect.Response[opendesignerv1.ClaimIntentResponse], error) {
	h, err := s.m.HubFor(req.Msg.GetDocId())
	if err != nil {
		return nil, connect.NewError(connect.CodeNotFound, err)
	}
	wait := min(time.Duration(req.Msg.GetWaitSeconds())*time.Second, maxClaimWait)
	deadline := time.NewTimer(wait)
	defer deadline.Stop()
	for {
		// Read the wake-up channel BEFORE looking, so a request posted in between is not missed.
		h.intents.mu.Lock()
		changed := h.intents.changed
		h.intents.mu.Unlock()
		it, err := h.intents.tryClaim(req.Msg.GetId(), req.Msg.GetClientId())
		if err != nil {
			return nil, connect.NewError(connect.CodeFailedPrecondition, fmt.Errorf("claim_intent: %w", err))
		}
		if it != nil {
			return connect.NewResponse(&opendesignerv1.ClaimIntentResponse{Intent: it}), nil
		}
		if wait == 0 || req.Msg.GetId() != "" {
			return connect.NewResponse(&opendesignerv1.ClaimIntentResponse{NoneAvailable: true}), nil
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-deadline.C:
			return connect.NewResponse(&opendesignerv1.ClaimIntentResponse{NoneAvailable: true}), nil
		case <-changed:
		}
	}
}

// FinishIntent: the agent closes a request it claimed.
func (s *DocumentService) FinishIntent(_ context.Context, req *connect.Request[opendesignerv1.FinishIntentRequest]) (*connect.Response[opendesignerv1.FinishIntentResponse], error) {
	h, err := s.m.HubFor(req.Msg.GetDocId())
	if err != nil {
		return nil, connect.NewError(connect.CodeNotFound, err)
	}
	it, err := h.intents.finish(req.Msg.GetId(), req.Msg.GetStatus(), req.Msg.GetSummary())
	if err != nil {
		return nil, connect.NewError(connect.CodeFailedPrecondition, fmt.Errorf("finish_intent: %w", err))
	}
	return connect.NewResponse(&opendesignerv1.FinishIntentResponse{Intent: it}), nil
}
