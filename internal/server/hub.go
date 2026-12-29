// Package server: hub per-doc + handler Connect.
package server

import (
	"errors"
	"fmt"
	"log"
	"strings"
	"sync"

	opendesignerv1 "github.com/bernardoforcillo/opendesigner/gen/opendesigner/v1"
	"github.com/bernardoforcillo/opendesigner/internal/core"
	"github.com/bernardoforcillo/opendesigner/internal/store"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type subscriber struct {
	ch chan *opendesignerv1.OpRecord
	// closeOnce guards close(ch) in the cancel func returned by Subscribe:
	// cancel must be safe to call more than once (matching the idiomatic
	// Go convention of idempotent cancel funcs, e.g. context.CancelFunc),
	// since callers with multiple exit paths (e.g. a Sync handler that
	// cancels on both an incoming error and a deferred cleanup) may invoke
	// it more than once. Without this, a second close(ch) panics.
	closeOnce sync.Once
}

// subscriberChanCap is how many LIVE records a subscriber may fall behind by
// before Submit ends its stream. Subscribe adds it on top of that
// subscriber's own catch-up backlog (see Subscribe), so the backlog never
// eats into this allowance and registering never blocks.
const subscriberChanCap = 256

// snapshotEveryOps is how many applied ops trigger a snapshot.
//
// The policy is op-count, not a "T seconds of quiet" timer, because every
// cost a snapshot exists to bound is a function of op count and none of them
// is a function of time: the oplog's length, h.history's length, and the
// replay work NewHub does at startup all grow per op. A quiet-period timer
// gets both ends of that wrong. It fires on an idle editor where nothing
// changed (writing the same snapshot again, waking the disk), and it does not
// fire at all during exactly the sustained activity that needs it -- one
// pointer drag emits ~20 ops, so a user who never pauses for T seconds
// accumulates an unbounded log while the timer waits for a quiet moment that
// never comes. An op count makes the bound explicit and checkable: the oplog
// holds at most snapshotEveryOps records plus whatever arrives while a
// snapshot is in flight, and h.history holds the same.
//
// It is also the only policy that is deterministically testable -- the test
// submits N ops and asserts, instead of sleeping and hoping -- and it needs no
// background ticker, so the Hub gains no goroutine that M0 has nowhere to stop.
//
// 256 is about 13 drags' worth of ops: frequent enough that a restart replays
// a trivial log, rare enough that the write is invisible next to the per-op
// fsync Append already does.
const snapshotEveryOps = 256

// ErrHistoryTooOld reports that a subscriber asked to resume from a seq whose
// records have already been folded into a snapshot and dropped -- the hub
// cannot serve that catch-up from either memory or the (compacted) oplog.
//
// It exists because compaction makes the gap reachable: before it, h.history
// held every record ever applied, so any since_seq could be served. Serving a
// partial backlog instead would hand the client a silent hole in its op
// stream, which is precisely how a node created in the missing range never
// appears and every later op on it is dropped on the floor. The client's
// recovery is to re-open the document (OpenDocument returns a snapshot and
// the seq it is current to) and subscribe from there.
var ErrHistoryTooOld = errors.New("since_seq is older than the oldest retained record")

// ErrSubscriberTooSlow reports that the hub ended a subscriber's stream
// because it fell subscriberChanCap live records behind and the next record
// had nowhere to go.
//
// It is the reason the RPC layer needs it: a stream the hub ended looks, on
// the wire, exactly like a stream that ended because the server shut down or
// because the client cancelled -- unless the handler says so. Reporting this
// as a clean end-of-stream would turn "the client silently misses one op"
// into "the client silently stops receiving anything, forever". The client's
// recovery is the same one ErrHistoryTooOld asks for, only cheaper: reconnect
// with since_seq at its last applied record and let the catch-up backlog fill
// the gap.
var ErrSubscriberTooSlow = errors.New("subscriber fell behind the op stream and its records could not be buffered")

// documentBundle is the persistence one Hub needs, which *store.Bundle
// provides and nothing else implements in production.
//
// It is an interface so the hub's lock discipline can be tested against a
// bundle whose disk work can be held open mid-flight. What has to be proved
// is what the hub does WHILE the bundle is busy, and a real bundle's writes
// finish in microseconds -- there is no way to observe the window from
// outside, and a seam inside the hub cannot model it either, because the
// contention is between two bundle calls: store.Bundle serialises Append and
// Snapshot on b.mu (compaction rewrites the very file Append appends to), so
// a Submit landing during a snapshot waits for it.
type documentBundle interface {
	Load() (*opendesignerv1.Document, uint64, error)
	History() ([]*opendesignerv1.OpRecord, error)
	Append(rec *opendesignerv1.OpRecord) error
	Snapshot(doc *opendesignerv1.Document, seq uint64) error
}

// versionStore returns the bundle that keeps the document's named versions (always a
// *store.Bundle in production; a hub over a test double has none).
func (h *Hub) versionStore() (*store.Bundle, bool) {
	b, ok := h.bundle.(*store.Bundle)
	return b, ok
}

// Hub serializes the Ops of ONE document and rebroadcasts them to the subscribers.
type Hub struct {
	// versions: per-property LWW registers; guarded by writeMu (see propversions.go).
	versions propVersions

	// writeMu admits one submitter at a time and is held for the whole of
	// Submit, bundle.Append included, so the order in which records are
	// assigned seqs is the order in which they are appended and published.
	//
	// It is deliberately not h.mu. Append fsyncs, and it waits on the bundle
	// lock whenever a background snapshot is compacting the same document --
	// a wait no lock discipline can remove, since the compaction rewrites the
	// file Append appends to. Splitting the two locks means that wait delays
	// other WRITERS to this one document and nothing else: h.mu, which is
	// what OpenDocument's Snapshot() and Subscribe need, is never held across
	// any disk work.
	//
	// Lock order is writeMu -> mu, and never the reverse. Nothing takes
	// writeMu while holding mu (runSnapshot takes mu alone, after
	// Bundle.Snapshot has returned).
	writeMu sync.Mutex

	mu      sync.Mutex
	bundle  documentBundle
	doc     *opendesignerv1.Document
	seq     uint64
	history []*opendesignerv1.OpRecord // record dallo snapshot in poi (per catch-up)
	subs    map[*subscriber]struct{}

	// presence is who is looking at this document right now; ephemeral and
	// independent of the op-log (see presence.go).
	presence *presenceRoom

	// jobs hands outputs only an editor can make (PDF, EPUB...) to an editor that has the document open (see jobs.go).
	jobs *jobRoom
	// intents holds the person's requests for the connected agent (see intents.go).
	intents *intentRoom

	// historyBase is the seq of the newest record NOT in history: everything
	// at or below it has been snapshotted and dropped. Subscribe uses it to
	// tell "you are up to date" from "what you are asking for is gone".
	historyBase uint64

	// snapshotEvery is snapshotEveryOps, per-hub so tests can pick a small
	// threshold instead of paying for hundreds of real fsyncs.
	snapshotEvery int
	sinceSnapshot int  // ops applied since the last snapshot was started
	snapshotting  bool // a snapshot goroutine is running
	// snapshotErr is the last background snapshot's outcome. A failed
	// snapshot loses nothing (the oplog still holds every op) so it must not
	// fail the Submit that triggered it, but it must not vanish either.
	snapshotErr error
	// snapshots tracks in-flight snapshot goroutines, so a test -- or a
	// graceful shutdown, when there is one -- can wait for the disk work to
	// finish instead of racing it.
	snapshots sync.WaitGroup
}

func NewHub(b *store.Bundle) (*Hub, error) { return newHub(b) }

// newHub is NewHub over the bundle behaviour the Hub actually uses; see
// documentBundle.
func newHub(b documentBundle) (*Hub, error) {
	doc, seq, err := b.Load()
	if err != nil {
		return nil, err
	}
	// Load only replays the persisted oplog into doc; it doesn't hand back
	// the individual records. Reconstruct history from the bundle too, so
	// Subscribe's catch-up still works for sinceSeq below this hub's
	// startup seq after a server restart/reopen of an existing document.
	history, err := b.History()
	if err != nil {
		return nil, err
	}
	// b.History() returns exactly the records the persisted snapshot does not
	// already contain, so the first one marks where the retained history
	// starts; with none, everything on disk is folded into the snapshot and
	// the base is the loaded seq. Deriving it from the records themselves
	// keeps it true even for a bundle recovering from a crash between the
	// snapshot and its compaction.
	base := seq
	if len(history) > 0 {
		base = history[0].GetSeq() - 1
	}
	return &Hub{
		bundle:        b,
		doc:           doc,
		seq:           seq,
		history:       history,
		historyBase:   base,
		subs:          map[*subscriber]struct{}{},
		presence:      newPresenceRoom(),
		jobs:          newJobRoom(),
		intents:       newIntentRoom(),
		snapshotEvery: snapshotEveryOps,
	}, nil
}

func (h *Hub) Submit(clientID string, op *opendesignerv1.Op) (*opendesignerv1.OpRecord, error) {
	// One submitter at a time, for the whole call: the seq a record is
	// assigned must be the order it is appended to the oplog and published
	// in. See writeMu for why this is not h.mu.
	h.writeMu.Lock()
	defer h.writeMu.Unlock()
	return h.applyLocked(clientID, op)
}

// submitLocked applies ops one after the other with writeMu already held by the caller, which is how a
// multi-op change (a library import) is planned against the state it is applied to.
func (h *Hub) submitLocked(clientID string, ops []*opendesignerv1.Op) error {
	for _, op := range ops {
		if _, err := h.applyLocked(clientID, op); err != nil {
			return err
		}
	}
	return nil
}

// applyLocked is Submit's body; writeMu must be held.
func (h *Hub) applyLocked(clientID string, op *opendesignerv1.Op) (*opendesignerv1.OpRecord, error) {
	// h.doc and h.seq are written only by a Submit, so writeMu already pins
	// them for the rest of this call; h.mu is taken for the read itself so a
	// concurrent reader never sees a torn (doc, seq) pair -- and so the two
	// goroutines' accesses are properly ordered.
	h.mu.Lock()
	base, baseSeq := h.doc, h.seq
	h.mu.Unlock()

	// core.Apply mutates its Document argument in place, and for CreateNode
	// it aliases op's Node straight into doc.Nodes without copying it. Apply
	// to a scratch clone of the published document first, and publish it as
	// the new h.doc only after the record has been durably appended: if
	// Append fails, h.doc must be left exactly as it was, or the in-memory
	// document would silently diverge from the persisted oplog for the rest
	// of the process's life. h.seq is a different story -- see the Append
	// error handling below, which burns it precisely so it is NOT left as it
	// was. As a side benefit, every successful generation of h.doc is now a
	// fresh proto.Clone, so a node object touched while
	// applying one op can never again be the same Go object touched while
	// applying a later op on that same node id.
	//
	// Apply a clone of op (never the caller's op) to next: core.Apply's
	// CreateNode aliases its op's Node straight into doc.Nodes, so applying
	// the caller's own op would leave h.doc aliasing caller-owned objects
	// post-commit, contradicting the promise that the caller is free to
	// reuse or mutate op once Submit returns.
	//
	// The clone is COPY-ON-WRITE: the node map is copied by pointer
	// (O(N) but cheap) and only the nodes the op writes are really cloned
	// (core.ApplyShared). The deep clone of the whole document was 85% of
	// a Submit at 5,000 nodes.
	//
	// Per-property conflict resolution comes first: losing mask paths are
	// dropped from the op that is applied AND recorded (see propVersions).
	if h.versions == nil {
		h.versions = propVersions{}
	}
	op, commitVersions := h.versions.resolve(clientID, op, baseSeq)
	next := cowClone(base)
	if err := core.ApplyShared(next, proto.Clone(op).(*opendesignerv1.Op), core.NewShared()); err != nil {
		return nil, err
	}

	rec := &opendesignerv1.OpRecord{
		Seq:      baseSeq + 1,
		Ts:       timestamppb.Now(),
		ClientId: clientID,
		// A second, independent clone of op — not the pointer applied to
		// next above, and not the caller's op. rec is retained in h.history
		// and handed to subscriber goroutines that read/marshal it outside
		// h.mu, so it must not alias a node object living inside h.doc
		// (which a later SetProps on that node would mutate in place and so
		// silently corrupt this historical record), nor the caller's op.
		Op: proto.Clone(op).(*opendesignerv1.Op),
	}
	// Durable before published, and outside h.mu. Append fsyncs, and it blocks
	// on the bundle lock for the length of a whole snapshot whenever one is
	// compacting this document. Holding the state lock across that is what
	// made OpenDocument and Subscribe -- which need nothing but memory --
	// stall behind another client's drag.
	if err := h.bundle.Append(rec); err != nil {
		// Burn rec.Seq before returning. Append documents itself as
		// all-or-nothing, but its own rollback can itself fail (a second,
		// independent disk fault while truncating the partial write it just
		// detected), and there is no way for Submit to tell "definitely not
		// persisted" apart from "persisted despite the error" -- both surface
		// identically as err != nil here. Reusing rec.Seq for a later op is
		// safe if the former is true and catastrophic if the latter is: Load
		// would then find two records claiming the same seq and silently
		// keep whichever comes first in the file, discarding the other --
		// regardless of which Submit the client was actually told succeeded.
		//
		// h.doc is deliberately NOT advanced to next: base is exactly what
		// Bundle.Load can reconstruct from disk right now, so the failed op's
		// mutation must not appear in memory either. If Append's bytes did
		// land despite the error, a restart -- which recomputes h.seq purely
		// by replaying whatever is actually on disk, not from this counter
		// -- independently picks that record up; burning the seq here only
		// has to hold until then.
		h.mu.Lock()
		h.seq = rec.Seq
		h.mu.Unlock()
		return nil, err
	}

	// Publish: the new document generation, the record and the broadcast all
	// become visible in one hold of h.mu, so a Subscribe either registers
	// before it (and receives rec on its channel) or after it (and finds rec
	// in its catch-up backlog), never neither and never both.
	commitVersions()
	h.mu.Lock()
	defer h.mu.Unlock()
	h.doc = next
	h.seq = rec.Seq
	h.history = append(h.history, rec)
	for s := range h.subs {
		select {
		case s.ch <- rec:
		default:
			// Subscriber too slow to keep up: dropping rec and leaving the
			// stream open would give it a permanent, silent hole in its op
			// sequence -- nothing about an open stream ever tells a client to
			// resync, so the since_seq re-alignment the design relies on
			// would never trigger. End the stream instead: unregister and
			// close its channel right here, exactly what cancel() below does,
			// made idempotent by closeOnce so the Subscribe RPC handler's own
			// deferred cancel() on this same subscriber is a no-op when it
			// runs afterwards. Its next receive reports closed, the handler
			// reports ErrSubscriberTooSlow, and the client's reconnect
			// (resuming from its last applied seq) is what catches it up.
			//
			// Reaching this at all means the subscriber failed to drain
			// subscriberChanCap LIVE records: Subscribe sizes its channel to
			// its catch-up backlog PLUS that allowance, so a client is never
			// disconnected merely for having just connected.
			h.endSubscriberLocked(s)
		}
	}
	h.maybeSnapshotLocked()
	return rec, nil
}

// endSubscriberLocked unregisters s and closes its channel -- the hub's only
// way of telling a subscriber's stream to stop. h.mu must be held.
//
// It is the same pair of steps the cancel func returned by Subscribe performs,
// and closeOnce makes running both safe: the RPC handler's deferred cancel()
// still fires after the hub has ended the stream from under it.
func (h *Hub) endSubscriberLocked(s *subscriber) {
	delete(h.subs, s)
	s.closeOnce.Do(func() { close(s.ch) })
}

// maybeSnapshotLocked starts a snapshot when enough ops have been applied
// since the last one. h.mu must be held.
//
// The disk work runs on its own goroutine and takes no hub lock, so the
// Submit that triggered it returns as soon as its own op is durable: a
// snapshot marshals the whole document, writes it, fsyncs it, then rewrites
// and fsyncs the oplog, and doing that inline would add all of it to the
// latency of one client's pointermove.
//
// h.doc is handed over without a clone. That is safe because Submit never
// mutates a published document: it applies to a fresh proto.Clone and only
// then publishes it, so the generation captured here is frozen for good.
// Cloning it anyway would be an O(document) copy under the lock -- the exact
// cost this indirection exists to avoid.
func (h *Hub) maybeSnapshotLocked() {
	h.sinceSnapshot++
	if h.snapshotEvery <= 0 || h.sinceSnapshot < h.snapshotEvery || h.snapshotting {
		return
	}
	// Reset before starting, so ops applied while this snapshot is in flight
	// count towards the next one rather than being lost or double-counted.
	h.sinceSnapshot = 0
	h.snapshotting = true
	doc, seq := h.doc, h.seq
	h.snapshots.Add(1)
	go h.runSnapshot(doc, seq)
}

// runSnapshot persists doc as the snapshot at seq and, once it is durable,
// drops the records it now covers from the in-memory history.
//
// It holds no hub lock while writing, so OpenDocument, Subscribe and every
// other reader keep working throughout -- but only because Submit does not
// hold one across bundle.Append either. A Submit landing in this window can
// still wait on the bundle's own lock, and irreducibly so: the compaction
// rewrites the very file Append appends to. What that wait must not do is
// spread, and it does not -- it is taken holding writeMu alone, so it delays
// other writers to this one document and no reader anywhere. Bundle.Snapshot
// keeps it short by writing and fsyncing the document (the part that grows
// with the drawing) before it takes that lock at all.
func (h *Hub) runSnapshot(doc *opendesignerv1.Document, seq uint64) {
	defer h.snapshots.Done()
	err := h.bundle.Snapshot(doc, seq)
	// Whether the snapshot is ON DISK is not the same question as whether the
	// call succeeded. Its last step -- refreshing meta.json's updatedAt --
	// runs after the document and the compacted oplog have both been fsynced,
	// and reports its own failure as store.ErrSnapshotCommitted. Reading that
	// as "no snapshot happened" would keep every record the snapshot already
	// covers in h.history for the life of the process while historyBase fell
	// permanently behind the seq on disk: the unbounded-history fix would
	// silently stop applying, for a stale timestamp.
	committed := err == nil || errors.Is(err, store.ErrSnapshotCommitted)

	// h.mu is taken only after Bundle.Snapshot has returned, i.e. after it has
	// released the bundle lock. That keeps one lock order everywhere (h.mu then
	// b.mu, as in Submit -> Append); holding h.mu across the call would invert
	// it here and deadlock against any concurrent Submit.
	h.mu.Lock()
	defer h.mu.Unlock()
	h.snapshotting = false
	h.snapshotErr = err
	switch {
	case err == nil:
	case committed:
		// Logged, not swallowed: the document is as durable as after a clean
		// snapshot, but its recorded "last modified" is stale until the next
		// one, and a workspace whose identity files cannot be written is
		// worth knowing about.
		log.Printf("opendesigner: snapshot of document %s at seq %d committed, but its identity file was not refreshed: %v", doc.GetId(), seq, err)
	default:
		// Not fatal: every op is already in the oplog, so the document is
		// intact and simply stays uncompacted. Retrying immediately would
		// hammer a disk that is out of space or failing, so the reset in
		// maybeSnapshotLocked already gives this a full snapshotEvery-op
		// backoff. Logged because a durability failure that only ever shows
		// up as unexplained memory growth is worse than a noisy line.
		log.Printf("opendesigner: snapshot of document %s at seq %d failed: %v", doc.GetId(), seq, err)
		return
	}
	h.trimHistoryLocked(seq)
}

// trimHistoryLocked drops the records at or below seq: the snapshot on disk
// now contains them, so no catch-up can still need them. h.mu must be held.
//
// Without this, h.history is every record ever applied and grows for the life
// of the process (and Manager never evicts a hub, so it is never released) --
// which also made Subscribe allocate and fill a channel sized to that entire
// backlog, under the hub lock.
func (h *Hub) trimHistoryLocked(seq uint64) {
	if seq <= h.historyBase {
		return
	}
	i := 0
	for i < len(h.history) && h.history[i].GetSeq() <= seq {
		i++
	}
	h.historyBase = seq
	if i == 0 {
		return
	}
	// Copy into a right-sized slice rather than re-slicing: h.history[i:]
	// keeps the whole original backing array (and every dropped record)
	// reachable, so the memory this exists to release would never be freed.
	rest := make([]*opendesignerv1.OpRecord, len(h.history)-i)
	copy(rest, h.history[i:])
	h.history = rest
}

// waitSnapshots blocks until every in-flight background snapshot has
// finished. Tests use it to assert on the state a snapshot leaves behind
// without racing it.
func (h *Hub) waitSnapshots() { h.snapshots.Wait() }

// Subscribe registers a subscriber and returns its channel, a cancel func,
// and an error when the requested catch-up cannot be served (ErrHistoryTooOld).
//
// The whole function runs under one hold of h.mu, and that was deliberately
// NOT narrowed to just the h.subs[s] = ... registration. It cannot be split
// without breaking one of the two guarantees callers rely on:
//
//   - Filling the channel (backlog copy) must finish BEFORE registration, or
//     a concurrent Submit landing in between could broadcast a live record
//     into s.ch ahead of the backlog this call already decided to send --
//     the subscriber would see that record before its own catch-up, which
//     breaks the seq-ordering guarantee every caller depends on.
//   - Registration must happen in the SAME critical section as the backlog
//     read (h.history / historyBase), or a concurrent Submit landing between
//     "read backlog" and "register" would be neither in the backlog (it
//     wasn't applied yet when this call read history) nor broadcast live
//     (this subscriber wasn't registered yet) -- silently lost, exactly the
//     failure mode the broadcast fix in Submit exists to prevent on the
//     other side of this same handoff.
//
// Together those force backlog-read, channel-fill and registration into one
// atomic unit. What used to make that unit expensive -- an unbounded
// h.history -- is already fixed by the snapshot/compaction wiring (history
// is now capped at roughly snapshotEveryOps records), so what remains under
// the lock is a bounded, in-memory copy, not the unbounded-and-growing one
// the finding this comment answers was written against.
func (h *Hub) Subscribe(sinceSeq uint64) (<-chan *opendesignerv1.OpRecord, func(), error) {
	h.mu.Lock()
	defer h.mu.Unlock()

	// Everything at or below historyBase has been snapshotted away. Refuse
	// rather than deliver a backlog with a hole in it: see ErrHistoryTooOld.
	if sinceSeq < h.historyBase {
		return nil, nil, fmt.Errorf("%w: since_seq %d, oldest retained record %d", ErrHistoryTooOld, sinceSeq, h.historyBase+1)
	}

	var backlog []*opendesignerv1.OpRecord
	for _, rec := range h.history {
		if rec.Seq > sinceSeq {
			backlog = append(backlog, rec)
		}
	}

	// Size the channel to the whole catch-up backlog PLUS a full
	// subscriberChanCap of live headroom -- a sum, deliberately not a
	// max(). Two separate requirements ride on this number:
	//
	//   - Fitting the backlog up front is what keeps registering a
	//     subscriber from ever blocking. The backlog is bounded by the
	//     snapshot policy now, but it is still routinely larger than
	//     subscriberChanCap between snapshots; a blocking send here -- while
	//     still holding h.mu, before the caller has any chance to drain a
	//     channel it hasn't even received yet -- would deadlock this call
	//     forever and, because h.mu is held, every other Submit/Subscribe/
	//     Snapshot on the Hub right along with it.
	//   - The headroom is what makes "cannot keep up" mean it. Submit now
	//     ENDS the stream of a subscriber whose channel is full instead of
	//     dropping the record, so a max() -- which leaves a backlogged
	//     subscriber's channel exactly 100% full the instant Subscribe
	//     returns -- would disconnect a perfectly healthy client on the very
	//     next op, before it had read a single record. That is a routine
	//     state, not an exotic one: h.history holds up to snapshotEveryOps
	//     (== subscriberChanCap) records between snapshots, and NewHub
	//     rebuilds a backlog exactly that size from the oplog after a
	//     restart, so every reconnecting client would hit it -- and hit it
	//     again on each reconnect. With the sum, being disconnected means the
	//     subscriber genuinely failed to drain subscriberChanCap LIVE records
	//     on top of everything it asked to catch up on.
	s := &subscriber{ch: make(chan *opendesignerv1.OpRecord, len(backlog)+subscriberChanCap)}
	for _, rec := range backlog {
		s.ch <- rec
	}

	h.subs[s] = struct{}{}
	cancel := func() {
		h.mu.Lock()
		delete(h.subs, s)
		h.mu.Unlock()
		// Idempotent: cancel is a func(), not a method, so nothing stops a
		// caller from invoking it more than once (e.g. once on an error
		// path and once in a deferred cleanup); sync.Once makes a repeat
		// call a no-op instead of a close-of-closed-channel panic.
		s.closeOnce.Do(func() { close(s.ch) })
	}
	return s.ch, cancel, nil
}

func (h *Hub) Snapshot() (*opendesignerv1.Document, uint64) {
	h.mu.Lock()
	defer h.mu.Unlock()
	return proto.Clone(h.doc).(*opendesignerv1.Document), h.seq
}

// cowClone copies a document while sharing the NODES with the original: pages and
// components (few) are deep-cloned, the node map is copied by
// pointer. Whoever writes it must go through core.ApplyShared, which clones a node
// before modifying it; no node of the original is ever mutated.
func cowClone(d *opendesignerv1.Document) *opendesignerv1.Document {
	next := &opendesignerv1.Document{
		Id: d.GetId(), Name: d.GetName(), SchemaVersion: d.GetSchemaVersion(),
		Nodes: make(map[string]*opendesignerv1.Node, len(d.GetNodes())),
	}
	for _, p := range d.GetPages() {
		next.Pages = append(next.Pages, proto.Clone(p).(*opendesignerv1.Page))
	}
	for k, n := range d.GetNodes() {
		next.Nodes[k] = n
	}
	// Document settings, layers and object styles: tiny, deep-cloned. Forgetting one here would lose it at
	// the next op (the live document is rebuilt from this clone on every Submit).
	if d.GetSettings() != nil {
		next.Settings = proto.Clone(d.GetSettings()).(*opendesignerv1.DocSettings)
	}
	for _, l := range d.GetLayers() {
		next.Layers = append(next.Layers, proto.Clone(l).(*opendesignerv1.Layer))
	}
	if len(d.GetObjectStyles()) > 0 {
		next.ObjectStyles = make(map[string]*opendesignerv1.ObjectStyleDef, len(d.GetObjectStyles()))
		for k, o := range d.GetObjectStyles() {
			next.ObjectStyles[k] = proto.Clone(o).(*opendesignerv1.ObjectStyleDef)
		}
	}
	// Flows and transitions: few, deep-cloned (core does not mutate them in place).
	if len(d.GetFlows()) > 0 {
		next.Flows = make(map[string]*opendesignerv1.Flow, len(d.GetFlows()))
		for k, f := range d.GetFlows() {
			next.Flows[k] = proto.Clone(f).(*opendesignerv1.Flow)
		}
	}
	if len(d.GetTransitions()) > 0 {
		next.Transitions = make(map[string]*opendesignerv1.Transition, len(d.GetTransitions()))
		for k, t := range d.GetTransitions() {
			next.Transitions[k] = proto.Clone(t).(*opendesignerv1.Transition)
		}
	}
	// Animation clips: few, deep-cloned (cascadeClips replaces the
	// touched entries with copies, but setClip writes the op's pointer).
	if len(d.GetClips()) > 0 {
		next.Clips = make(map[string]*opendesignerv1.Clip, len(d.GetClips()))
		for k, c := range d.GetClips() {
			next.Clips[k] = proto.Clone(c).(*opendesignerv1.Clip)
		}
	}
	// Variables: few, deep-cloned (setCollection drops the values of removed
	// modes from the variables in place).
	if len(d.GetCollections()) > 0 {
		next.Collections = make(map[string]*opendesignerv1.VariableCollection, len(d.GetCollections()))
		for k, c := range d.GetCollections() {
			next.Collections[k] = proto.Clone(c).(*opendesignerv1.VariableCollection)
		}
	}
	if len(d.GetVariables()) > 0 {
		next.Variables = make(map[string]*opendesignerv1.Variable, len(d.GetVariables()))
		for k, v := range d.GetVariables() {
			next.Variables[k] = proto.Clone(v).(*opendesignerv1.Variable)
		}
	}
	// Typography: few, deep-cloned.
	if len(d.GetFonts()) > 0 {
		next.Fonts = make(map[string]*opendesignerv1.FontFace, len(d.GetFonts()))
		for k, f := range d.GetFonts() {
			next.Fonts[k] = proto.Clone(f).(*opendesignerv1.FontFace)
		}
	}
	if len(d.GetTextStyles()) > 0 {
		next.TextStyles = make(map[string]*opendesignerv1.TextStyleDef, len(d.GetTextStyles()))
		for k, t := range d.GetTextStyles() {
			next.TextStyles[k] = proto.Clone(t).(*opendesignerv1.TextStyleDef)
		}
	}
	// Shared paint and effect styles: few, deep-cloned.
	if len(d.GetPaintStyles()) > 0 {
		next.PaintStyles = make(map[string]*opendesignerv1.PaintStyleDef, len(d.GetPaintStyles()))
		for k, p := range d.GetPaintStyles() {
			next.PaintStyles[k] = proto.Clone(p).(*opendesignerv1.PaintStyleDef)
		}
	}
	if len(d.GetEffectStyles()) > 0 {
		next.EffectStyles = make(map[string]*opendesignerv1.EffectStyleDef, len(d.GetEffectStyles()))
		for k, e := range d.GetEffectStyles() {
			next.EffectStyles[k] = proto.Clone(e).(*opendesignerv1.EffectStyleDef)
		}
	}
	// Comments: few, deep-cloned.
	if len(d.GetComments()) > 0 {
		next.Comments = make(map[string]*opendesignerv1.Comment, len(d.GetComments()))
		for k, c := range d.GetComments() {
			next.Comments[k] = proto.Clone(c).(*opendesignerv1.Comment)
		}
	}
	// Dev mode: annotations are few and deep-cloned; a ready entry carries a snapshot of a
	// whole frame, so entries are shared (core replaces them, it never edits one in place).
	if len(d.GetAnnotations()) > 0 {
		next.Annotations = make(map[string]*opendesignerv1.Annotation, len(d.GetAnnotations()))
		for k, a := range d.GetAnnotations() {
			next.Annotations[k] = proto.Clone(a).(*opendesignerv1.Annotation)
		}
	}
	if len(d.GetReadyForDev()) > 0 {
		next.ReadyForDev = make(map[string]*opendesignerv1.ReadyForDev, len(d.GetReadyForDev()))
		for k, r := range d.GetReadyForDev() {
			next.ReadyForDev[k] = r
		}
	}
	// Component sets: few, deep-cloned.
	if len(d.GetComponentSets()) > 0 {
		next.ComponentSets = make(map[string]*opendesignerv1.ComponentSet, len(d.GetComponentSets()))
		for k, c := range d.GetComponentSets() {
			next.ComponentSets[k] = proto.Clone(c).(*opendesignerv1.ComponentSet)
		}
	}
	if len(d.GetComponents()) > 0 {
		next.Components = make(map[string]*opendesignerv1.Component, len(d.GetComponents()))
		for k, c := range d.GetComponents() {
			next.Components[k] = proto.Clone(c).(*opendesignerv1.Component)
		}
	}
	return next
}

// SetName renames the document: first durably (meta.json, if the
// bundle can do it), then in the in-memory copy that OpenDocument serves. It holds
// writeMu so as not to race a Submit, which builds the next
// document by copying the name from h.doc. h.doc is not mutated in place (it may
// be in the hands of a snapshot that is serializing it): it is replaced with
// a copy that shares the nodes.
func (h *Hub) SetName(name string) error {
	h.writeMu.Lock()
	defer h.writeMu.Unlock()
	if r, ok := h.bundle.(interface{ SetName(string) error }); ok {
		if err := r.SetName(name); err != nil {
			return err
		}
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	next := cowClone(h.doc)
	next.Name = strings.TrimSpace(name)
	h.doc = next
	return nil
}

// Name is the document's current name.
func (h *Hub) Name() string {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.doc.GetName()
}

// Subscribers is the number of Subscribe streams open on the document: whoever is
// watching it right now. Used by Manager.Delete so as not to delete from under
// someone's feet.
func (h *Hub) Subscribers() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.subs)
}

// Counts: how many screens (top-level frames) and how many flows the
// document has. It reads without cloning: it serves the Home.
func (h *Hub) Counts() (screens, flows int) {
	h.mu.Lock()
	defer h.mu.Unlock()
	return countDoc(h.doc)
}

// Vertical: the kind of work the document is for ("" = product); it serves the Home.
func (h *Hub) Vertical() string {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.doc.GetSettings().GetVertical()
}

// countDoc: screen = frame that is a direct child of a page (like
// web/src/flow/screens.ts).
func countDoc(d *opendesignerv1.Document) (screens, flows int) {
	pages := make(map[string]bool, len(d.GetPages()))
	for _, p := range d.GetPages() {
		pages[p.GetId()] = true
	}
	for _, n := range d.GetNodes() {
		if pages[n.GetParentId()] && n.GetFrame() != nil {
			screens++
		}
	}
	return screens, len(d.GetFlows())
}
