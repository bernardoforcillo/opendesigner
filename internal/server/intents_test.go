package server

import (
	"context"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	opendesignerv1 "github.com/bernardoforcillo/opendesigner/gen/opendesigner/v1"
)

func post(t *testing.T, svc *DocumentService, doc, text string) *opendesignerv1.Intent {
	t.Helper()
	r, err := svc.PostIntent(context.Background(), connect.NewRequest(&opendesignerv1.PostIntentRequest{DocId: doc, Text: text, Context: "ctx"}))
	if err != nil {
		t.Fatalf("post: %v", err)
	}
	return r.Msg.GetIntent()
}

func claim(svc *DocumentService, doc, id string, wait uint32) (*opendesignerv1.ClaimIntentResponse, error) {
	r, err := svc.ClaimIntent(context.Background(), connect.NewRequest(&opendesignerv1.ClaimIntentRequest{DocId: doc, Id: id, WaitSeconds: wait, ClientId: "mcp-1"}))
	if err != nil {
		return nil, err
	}
	return r.Msg, nil
}

func finish(svc *DocumentService, doc, id, status, summary string) (*opendesignerv1.Intent, error) {
	r, err := svc.FinishIntent(context.Background(), connect.NewRequest(&opendesignerv1.FinishIntentRequest{DocId: doc, Id: id, Status: status, Summary: summary}))
	if err != nil {
		return nil, err
	}
	return r.Msg.GetIntent(), nil
}

func TestIntentLifecycle(t *testing.T) {
	svc, _, doc := jobSetup(t)
	a, b := post(t, svc, doc, "  round the buttons "), post(t, svc, doc, "second")
	if a.GetStatus() != "pending" || a.GetText() != "round the buttons" {
		t.Fatalf("a = %v", a)
	}
	// The oldest pending one comes first, and only once.
	c, err := claim(svc, doc, "", 0)
	if err != nil || c.GetIntent().GetId() != a.GetId() || c.GetIntent().GetStatus() != "working" {
		t.Fatalf("claim = %v, %v", c, err)
	}
	if c.GetIntent().GetClaimedBy() != "mcp-1" {
		t.Fatalf("claimed by %q, want the agent that took it", c.GetIntent().GetClaimedBy())
	}
	c2, _ := claim(svc, doc, "", 0)
	if c2.GetIntent().GetId() != b.GetId() {
		t.Fatalf("second claim = %v", c2)
	}
	if c3, _ := claim(svc, doc, "", 0); !c3.GetNoneAvailable() {
		t.Fatalf("nothing should be left: %v", c3)
	}
	done, err := finish(svc, doc, a.GetId(), "done", "Rounded 4 buttons.")
	if err != nil || done.GetStatus() != "done" || done.GetSummary() != "Rounded 4 buttons." {
		t.Fatalf("finish = %v, %v", done, err)
	}
	// A closed request cannot be closed again, and the status is checked.
	if _, err := finish(svc, doc, a.GetId(), "done", "again"); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("second finish err = %v", err)
	}
	if _, err := finish(svc, doc, b.GetId(), "great", ""); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("bad status err = %v", err)
	}
}

func TestIntentCancelledWhileWorkingIsNotRevived(t *testing.T) {
	svc, _, doc := jobSetup(t)
	it := post(t, svc, doc, "x")
	if _, err := claim(svc, doc, "", 0); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.CancelIntent(context.Background(), connect.NewRequest(&opendesignerv1.CancelIntentRequest{DocId: doc, Id: it.GetId()})); err != nil {
		t.Fatal(err)
	}
	if _, err := finish(svc, doc, it.GetId(), "done", "late"); err == nil || !strings.Contains(err.Error(), "cancelled") {
		t.Fatalf("finish after cancel err = %v", err)
	}
	if _, err := svc.CancelIntent(context.Background(), connect.NewRequest(&opendesignerv1.CancelIntentRequest{DocId: doc, Id: it.GetId()})); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Fatalf("second cancel err = %v", err)
	}
}

func TestClaimWaitsForARequestPostedLater(t *testing.T) {
	svc, _, doc := jobSetup(t)
	got := make(chan *opendesignerv1.ClaimIntentResponse, 1)
	go func() {
		r, _ := claim(svc, doc, "", 5)
		got <- r
	}()
	time.Sleep(50 * time.Millisecond)
	it := post(t, svc, doc, "late one")
	select {
	case r := <-got:
		if r.GetIntent().GetId() != it.GetId() {
			t.Fatalf("claim = %v", r)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("the waiting claim did not wake up")
	}
}

func TestClaimGivesUpAfterTheWait(t *testing.T) {
	svc, _, doc := jobSetup(t)
	start := time.Now()
	r, err := claim(svc, doc, "", 1)
	if err != nil || !r.GetNoneAvailable() || time.Since(start) < 900*time.Millisecond {
		t.Fatalf("r=%v err=%v after %s", r, err, time.Since(start))
	}
}

func TestPostRefusesEmptyAndTooMany(t *testing.T) {
	svc, _, doc := jobSetup(t)
	if _, err := svc.PostIntent(context.Background(), connect.NewRequest(&opendesignerv1.PostIntentRequest{DocId: doc, Text: "   "})); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("empty err = %v", err)
	}
	for i := 0; i < maxPendingIntents; i++ {
		post(t, svc, doc, "r")
	}
	if _, err := svc.PostIntent(context.Background(), connect.NewRequest(&opendesignerv1.PostIntentRequest{DocId: doc, Text: "one too many"})); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("overflow err = %v", err)
	}
}

func TestIntentsKeepOnlyTheLastClosedOnes(t *testing.T) {
	svc, m, doc := jobSetup(t)
	for i := 0; i < intentsKept+5; i++ {
		it := post(t, svc, doc, "r")
		if _, err := claim(svc, doc, it.GetId(), 0); err != nil {
			t.Fatal(err)
		}
		if _, err := finish(svc, doc, it.GetId(), "done", ""); err != nil {
			t.Fatal(err)
		}
	}
	h, _ := m.HubFor(doc)
	if list, _ := h.intents.snapshot(); len(list) != intentsKept {
		t.Fatalf("kept %d, want %d", len(list), intentsKept)
	}
}

func TestWatchSnapshotWakesOnChange(t *testing.T) {
	svc, m, doc := jobSetup(t)
	h, _ := m.HubFor(doc)
	list, changed := h.intents.snapshot()
	if len(list) != 0 {
		t.Fatalf("list = %v", list)
	}
	post(t, svc, doc, "x")
	select {
	case <-changed:
	default:
		t.Fatal("a post must wake the watchers")
	}
}

func TestIntentRolesNeedEditToPostAndViewToWatch(t *testing.T) {
	for _, name := range []string{"PostIntent", "CancelIntent", "ClaimIntent", "FinishIntent"} {
		if _, need, _ := requiredRole(name, &opendesignerv1.PostIntentRequest{DocId: "d"}); need != roleEdit {
			t.Errorf("%s needs %v, want edit", name, need)
		}
	}
	if _, need, _ := requiredRole("WatchIntents", &opendesignerv1.WatchIntentsRequest{DocId: "d"}); need != roleView {
		t.Errorf("WatchIntents needs %v, want view", need)
	}
}
