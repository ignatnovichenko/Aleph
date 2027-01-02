package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

// Implements the same JSON boundary as Codex without an account or a model.
type recordings struct {
	mu      sync.Mutex
	threads []thread
	turns   []turn
	sent    []string
}

func (r *recordings) close() {}
func (r *recordings) call(ctx context.Context, m string, p fields, v any) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	var data any
	switch m {
	case "thread/list":
		rows := r.threads
		if p["cursor"] == "second" {
			rows = rows[pageSize:]
		}
		next := ""
		if len(rows) > pageSize {
			next = "second"
			rows = rows[:pageSize]
		}
		data = fields{"data": rows, "nextCursor": next}
	case "thread/read", "thread/resume":
		i := slices.IndexFunc(r.threads, func(x thread) bool { return x.ID == p["threadId"] })
		if i < 0 {
			return errRejected
		}
		data = fields{"thread": r.threads[i], "sandbox": fields{"type": "readOnly"}, "approvalPolicy": "on-request"}
	case "thread/turns/list":
		data = fields{"data": r.turns}
	case "config/read":
		data = fields{}
	case "thread/unsubscribe":
		return nil
	case "turn/start":
		prompt := p["input"].([]fields)[0]["text"].(string)
		r.sent = append(r.sent, prompt)
		txt, _ := json.Marshal(p["input"])
		msg := turn{ID: "received", Status: "completed", Items: []item{{Type: "userMessage", Content: txt}, {Type: "agentMessage", Text: "Reply"}}}
		r.turns = append([]turn{msg}, r.turns...)
		data = fields{"turn": msg}
	default:
		return errMethod
	}
	raw, _ := json.Marshal(data)
	return json.Unmarshal(raw, v)
}
func fakeHost(dir string, index int, count int) (*host, *recordings) {
	h := newHost(dir, nil)
	r := &recordings{}
	if err := os.MkdirAll(filepath.Join(dir, "sessions"), 0700); err != nil {
		panic(err)
	}
	for i := 0; i < count; i++ {
		path := "/projects/Beacon"
		if i%2 != 0 {
			path = "/other/Beacon"
		}
		id := fmt.Sprintf("019b8ec0-6c8c-7272-9b48-%012d", index*1000+i)
		file := filepath.Join(dir, "sessions", "rollout-"+id+".jsonl")
		if err := os.WriteFile(file, nil, 0600); err != nil {
			panic(err)
		}
		r.threads = append(r.threads, thread{ID: id, Path: file,
			Preview: fmt.Sprintf("Device %d • conversation %d — quarterly planning and design review", index, i), Updated: 1770000000 - int64(i),
			Cwd: path, Source: json.RawMessage(`"cli"`)})
	}
	r.turns = []turn{{ID: "start", Status: "completed", Items: []item{
		{Type: "userMessage", Content: json.RawMessage(`[{"type":"text","text":"Local question"},{"type":"localImage","path":"sensitive path"}]`)},
		{Type: "reasoning", Text: "private reasoning"}, {Type: "commandExecution", Text: "private output"},
		{Type: "agentMessage", Text: "Local reply"},
	}}}
	id := digest("profile", fmt.Sprint(index))
	h.sources[id] = source{profile{id, dir, "Demo"}, r}
	return h, r
}

func TestTeamNetwork(t *testing.T) {
	ctrl := testControl(t, false)
	h, rec := fakeHost(t.TempDir(), 1, 4)
	a := testDevice(t, ctrl, 1, h)
	b := testDevice(t, ctrl, 2, newHost(t.TempDir(), nil))
	c := testDevice(t, ctrl, 3, newHost(t.TempDir(), nil))
	va, vb, vc := waitDevices(t, a, 3), waitDevices(t, b, 3), waitDevices(t, c, 3)
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	other := func(n *network, v *view, q query) result { return n.fetch(ctx, v.nodes[va.self.ID], q) }
	if r := other(b, vb, query{Op: "list"}); r.Error != denied {
		t.Fatalf("uninvited %v", r.Error)
	}
	mine := h.handle(ctx, va.self.account, query{Op: "list"})
	if len(mine.Rows) != 4 {
		t.Fatalf("mine %+v", mine)
	}
	row := mine.Rows[0]
	group := team{Name: "Research", Members: []grant{{member: member{ID: vb.self.account.ID}}}, Projects: []project{{ID: row.Project}}}
	set := func() {
		rev := h.policy.current().Revision
		if res := a.command(ctx, request{Query: query{Op: "team"}, Team: &group, ConfigRevision: rev}); res.Result.Error != "" {
			t.Fatal(res.Result.Error)
		}
		group = h.policy.current().Teams[0]
	}
	set()
	shared := other(b, vb, query{Op: "list"})
	if len(shared.Rows) != 2 || !shared.Rows[0].ReadOnly || shared.Rows[0].LocalFolder != "" {
		t.Fatalf("project filter: %+v", shared)
	}
	q := query{Op: "read", Project: row.Project, Profile: row.Profile, Thread: row.Thread}
	history := other(b, vb, q)
	if len(history.Messages) != 2 || history.Messages[0].Text != "Local question" {
		t.Fatalf("history %+v", history)
	}
	if r := other(c, vc, q); r.Error != denied {
		t.Fatalf("not invited: %v", r.Error)
	}
	bad := q
	bad.Thread = mine.Rows[1].Thread
	if r := other(b, vb, bad); r.Error != denied {
		t.Fatalf("same basename: %v", r.Error)
	}
	send := q
	send.Op = "send"
	send.Nonce = "019b8ec0-6c8c-7272-9b48-4bb88c7ce62d"
	send.Prompt = "Continue here"
	send.Revision = history.Revision
	if r := other(b, vb, send); r.Error != denied {
		t.Fatalf("read-only: %v", r.Error)
	}
	group.Members[0].Write = true
	set()
	if r := other(b, vb, send); r.Error != changed {
		t.Fatalf("stale revision: %v", r.Error)
	}
	send.Nonce = "019b8ec0-6c8c-7272-9b48-4bb88c7ce62e"
	send.Revision = other(b, vb, q).Revision
	if r := other(b, vb, send); r.Error != "" {
		t.Fatalf("participant: %v", r.Error)
	}
	if r := other(b, vb, send); r.Error != "" {
		t.Fatalf("lost acknowledgement: %v", r.Error)
	}
	if len(rec.sent) != 1 || !strings.Contains(rec.sent[0], vb.self.Login) {
		t.Fatal("missing actor or duplicate")
	}
	if got := h.handle(ctx, va.self.account, q); len(got.Messages) != 4 || got.Messages[3].Text != "Reply" {
		t.Fatalf("host %+v", got)
	}
	// Moving an open conversation into the archive invalidates the member's
	// previous access, even if an app-server has not updated its index yet.
	home := h.sources[q.Profile].Home
	if err := os.Mkdir(filepath.Join(home, "archived_sessions"), 0700); err != nil {
		t.Fatal(err)
	}
	old := rec.threads[0].Path
	archived := filepath.Join(home, "archived_sessions", filepath.Base(old))
	if err := os.Rename(old, archived); err != nil {
		t.Fatal(err)
	}
	if r := other(b, vb, q); r.Error != denied {
		t.Fatalf("cached location: %v", r.Error)
	}
	rec.mu.Lock()
	rec.threads[0].Path = archived
	rec.mu.Unlock()
	if r := other(b, vb, q); r.Error != denied {
		t.Fatalf("archived member read: %v", r.Error)
	}
	readArchive := q
	readArchive.Archived = true
	if r := h.handle(ctx, va.self.account, readArchive); !r.ReadOnly || len(r.Messages) != 4 {
		t.Fatalf("owner archive %+v", r)
	}
	if err := os.Rename(archived, old); err != nil {
		t.Fatal(err)
	}
	rec.mu.Lock()
	rec.threads[0].Path = old
	rec.mu.Unlock()
	if r := h.policy.change(request{Remove: group.ID, ConfigRevision: h.policy.current().Revision}, va.self.account.ID, va.Members); r != "" {
		t.Fatal(r)
	}
	if r := other(b, vb, q); r.Error != denied {
		t.Fatalf("revoked: %v", r.Error)
	}
}

func TestLargePageContinuesAtFirstUnsentMessage(t *testing.T) {
	h, rec := fakeHost(t.TempDir(), 0, 1)
	a := account{ID: randomID(), Owner: true, Local: true}
	if err := h.policy.load(a.ID); err != nil {
		t.Fatal(err)
	}
	row := h.handle(t.Context(), a, query{Op: "list"}).Rows[0]
	q := query{Op: "read", Project: row.Project, Profile: row.Profile, Thread: row.Thread}
	var items []item
	for i := range 503 {
		items = append(items, item{Type: "agentMessage", ID: fmt.Sprint(i), Text: fmt.Sprint(i)})
	}
	items = append(items, item{Type: "agentMessage", ID: "big", Text: strings.Repeat("x", 280<<10)})
	rec.turns = []turn{{ID: "one", Items: items}}
	got := 0
	for page := 0; page < 5; page++ {
		r := h.handle(t.Context(), a, q)
		if r.Error != "" || len(r.Messages) == 0 {
			t.Fatalf("missing page %d: %s", page, r.Error)
		}
		if page == 0 && !r.Clipped {
			t.Fatal("oversized message")
		}
		for _, m := range slices.Backward(r.Messages) {
			if got > 0 && m.Text != fmt.Sprint(503-got) {
				t.Fatalf("gap or duplicate at %d", got)
			}
			got++
		}
		if r.More == "" {
			break
		}
		q.Cursor = r.More
	}
	if got != 504 {
		t.Fatalf("got %d of 504 messages", got)
	}
}

func TestArchivedWrite(t *testing.T) {
	h, rec := fakeHost(t.TempDir(), 0, 1)
	a := account{ID: randomID(), Local: true, Owner: true}
	if err := h.policy.load(a.ID); err != nil {
		t.Fatal(err)
	}
	page := h.handle(t.Context(), a, query{Op: "list"})
	if len(page.Rows) != 1 {
		t.Fatalf("initial list %+v", page)
	}
	row := page.Rows[0]
	q := query{Op: "read", Project: row.Project, Profile: row.Profile, Thread: row.Thread}
	q.Revision = h.handle(t.Context(), a, q).Revision
	arch := filepath.Join(h.sources[row.Profile].Home, "archived_sessions")
	if err := os.Mkdir(arch, 0700); err != nil {
		t.Fatal(err)
	}
	old := rec.threads[0].Path
	rec.threads[0].Path = filepath.Join(arch, filepath.Base(old))
	if err := os.Rename(old, rec.threads[0].Path); err != nil {
		t.Fatal(err)
	}
	q.Op = "send"
	q.Nonce = "019b8ec0-6c8c-7272-9b48-4bb88c7ce62f"
	q.Prompt = "Must not resume"
	if r := h.handle(t.Context(), a, q); r.Error != denied || len(rec.sent) != 0 {
		t.Fatalf("archived write: %v", r.Error)
	}
}

func TestCatalogBoundaries(t *testing.T) {
	h, rec := fakeHost(t.TempDir(), 0, 48)
	rec.threads[0].Originator = "T3 Code"
	rec.threads[1].Originator = "Up.computer"
	rec.threads[2].Source = json.RawMessage(`{"subAgent":"review"}`)
	rec.threads[3].Ephemeral = true
	rec.threads[4].Preview = "<environment_context>secret</environment_context> Hello"
	a := account{ID: randomID(), Owner: true, Local: true}
	if err := h.policy.load(a.ID); err != nil {
		t.Fatal(err)
	}
	page := h.handle(t.Context(), a, query{Op: "list"})
	if len(page.Rows) != 28 || page.Rows[0].Title != "Hello" || page.More == "" {
		t.Fatalf("count=%d next=%t", len(page.Rows), page.More != "")
	}
	if r := h.handle(t.Context(), a, query{Op: "list", Cursor: page.More, Search: "ignored"}); r.Error != expired {
		t.Fatal("cursor rebound")
	}
	if r := h.handle(t.Context(), a, query{Op: "list", Cursor: page.More}); len(r.Rows) != 16 {
		t.Fatal("missing page")
	}
	row := page.Rows[0]
	q := query{Op: "read", Thread: row.Thread, Project: row.Project, Profile: row.Profile}
	q.Revision = h.handle(t.Context(), a, q).Revision
	if r := h.handle(t.Context(), a, q); !r.Unchanged || len(r.Messages) != 0 {
		t.Fatal("unchanged transcript was retransmitted")
	}
	q.Op = "send"
	q.Prompt = "One response"
	out := make(chan result, 2)
	for _, nonce := range []string{"019b8ec0-6c8c-7272-9b48-4bb88c7ce62d", "019b8ec0-6c8c-7272-9b48-4bb88c7ce62f"} {
		copy := q
		copy.Nonce = nonce
		go func() { out <- h.handle(t.Context(), a, copy) }()
	}
	first, second := <-out, <-out
	if !(first.Error == "" && second.Error == busy || first.Error == busy && second.Error == "") || len(rec.sent) != 1 {
		t.Fatal("two simultaneous writers")
	}
}
