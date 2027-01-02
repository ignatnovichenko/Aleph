package main

import (
	"context"
	"encoding/json"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"
)

type thread struct {
	Path       string          `json:"path"`
	ID         string          `json:"id"`
	Cwd        string          `json:"cwd"`
	ProjectID  string          `json:"projectId"`
	Updated    int64           `json:"updatedAt"`
	Name       string          `json:"name"`
	Preview    string          `json:"preview"`
	Originator string          `json:"originator"`
	SourceType string          `json:"threadSource"`
	ParentID   string          `json:"parentThreadId"`
	Ephemeral  bool            `json:"ephemeral"`
	Source     json.RawMessage `json:"source"`
	Status     struct {
		Type string `json:"type"`
	} `json:"status"`
	Turns []turn `json:"turns"`
}

func (t thread) interactive() bool {
	if t.Ephemeral || !uuid.MatchString(t.ID) || t.ParentID != "" {
		return false
	}
	origin := strings.NewReplacer(".", "", "-", "", "_", "", " ", "").Replace(strings.ToLower(t.Originator))
	if origin == "aleph" || origin == "t3code" || origin == "upcomputer" || strings.HasPrefix(origin, "alephswarm") {
		return false
	}
	if strings.Contains(strings.ToLower(t.SourceType), "guardian") || strings.Contains(strings.ToLower(t.SourceType), "subagent") {
		return false
	}
	switch string(t.Source) {
	case `"cli"`, `"appServer"`, `"vscode"`, `"exec"`, `"unknown"`:
		return true
	}
	return false
}

type source struct {
	profile
	api provider
}
type bookmark struct {
	Key        string
	Expires    time.Time
	PerProfile map[string]string
	Before     string
	From       string
}

type host struct {
	policy   *policy
	sources  map[string]source
	mu       sync.Mutex
	pages    map[string]bookmark
	sending  map[string]bool
	receipts map[string]receipt
	shared   singleflight.Group
	slots    chan struct{}
	limiters map[string]*bucket
}

func newHost(dir string, profiles []profile) *host {
	h := &host{policy: &policy{dir: dir}, sources: map[string]source{}, pages: map[string]bookmark{},
		sending: map[string]bool{}, receipts: map[string]receipt{}, slots: make(chan struct{}, 24), limiters: map[string]*bucket{}}
	for _, p := range profiles {
		if hexID.MatchString(p.ID) && filepath.IsAbs(p.Home) && len(h.sources) < 32 {
			p.Name = label(p.Name, 160)
			h.sources[p.ID] = source{p, &client{home: p.Home}}
		}
	}
	return h
}
func (h *host) close() {
	for _, p := range h.sources {
		p.api.close()
	}
}

// Separate budgets for reading metadata and sending a model request. One
// client cannot drain another user's allowance with expensive repeated turns.
type bucket struct {
	at     time.Time
	credit float64
}

func (h *host) allowed(a account, send bool) bool {
	if a.Local {
		return true
	}
	key, rate, capacity := a.ID, 8.0, 32.0
	if send {
		key += ":write"
		rate, capacity = 0.25, 4
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	b := h.limiters[key]
	if b == nil {
		b = &bucket{credit: capacity}
		h.limiters[key] = b
	}
	now := time.Now()
	b.credit = min(capacity, b.credit+now.Sub(b.at).Seconds()*rate)
	b.at = now
	if b.credit < 1 {
		return false
	}
	b.credit--
	return true
}
func (h *host) store(b bookmark) string {
	h.mu.Lock()
	defer h.mu.Unlock()
	now := time.Now()
	if len(h.pages) >= 4096 {
		for k, v := range h.pages {
			if !v.Expires.After(now) {
				delete(h.pages, k)
			}
		}
		if len(h.pages) >= 4096 {
			for k := range h.pages {
				delete(h.pages, k)
				break
			}
		}
	}
	id := randomID()
	b.Expires = now.Add(30 * time.Minute)
	h.pages[id] = b
	return id
}

func (h *host) handle(ctx context.Context, a account, q query) result {
	if !q.valid() {
		return failure(invalid)
	}
	acl := h.policy.current()
	if !acl.visible(a) || (!a.Owner && q.Archived) {
		return failure(denied)
	}
	if !h.allowed(a, q.Op == "send") {
		return failure(busy)
	}
	select {
	case h.slots <- struct{}{}:
		defer func() { <-h.slots }()
	default:
		return failure(busy)
	}
	if len(h.sources) == 0 {
		return failure(unavailable)
	}
	key := digest(acl.Revision, a.ID, q.Op, q.Profile, q.Thread, q.Project, q.Search, stringBool(q.Archived), stringBool(a.Local))
	cursor := bookmark{Key: key}
	if q.Cursor != "" {
		h.mu.Lock()
		page, ok := h.pages[q.Cursor]
		h.mu.Unlock()
		if !ok || page.Key != key || time.Now().After(page.Expires) {
			return failure(expired)
		}
		cursor = page
	}
	var res result
	if q.Op == "list" {
		v, _, _ := h.shared.Do(key+"."+q.Cursor, func() (any, error) { return h.list(ctx, a, acl, q, cursor), nil })
		res = v.(result)
		// Let the reader retain older pages only under the exact same grant.
		if res.Error == "" {
			res.Revision = digest(acl.Revision, a.ID, stringBool(q.Archived))
		}
		if a.Local {
			h.policy.remember(res.Rows)
		}
	} else {
		p, ok := h.sources[q.Profile]
		role, _ := acl.permission(a, q.Project)
		if !ok || role == hidden {
			return failure(denied)
		}
		if q.Op == "send" {
			if role != write {
				return failure(denied)
			}
			return h.send(ctx, a, p, q, acl)
		}
		res = h.history(ctx, a, p, q, acl, cursor)
		res.ReadOnly = role != write || q.Archived
	}
	// Do not complete an in-flight read under a revoked grant.
	if !a.Owner && h.policy.current().Revision != acl.Revision {
		return failure(denied)
	}
	return res
}
func stringBool(on bool) string {
	if on {
		return "1"
	}
	return "0"
}

func folders(r rules, a account, p profile) []string {
	var out []string
	if a.Owner {
		return out
	}
	for _, t := range r.Teams {
		if !slices.ContainsFunc(t.Members, func(g grant) bool { return g.ID == a.ID }) {
			continue
		}
		for _, project := range t.Projects {
			if project.Profile == p.ID && !slices.Contains(out, project.Folder) {
				out = append(out, project.Folder)
			}
		}
	}
	return out
}

func (h *host) list(ctx context.Context, a account, acl rules, q query, b bookmark) result {
	var res result
	next := bookmark{Key: b.Key, PerProfile: map[string]string{}}
	success := 0
	for id, s := range h.sources {
		cursor, ok := b.PerProfile[id]
		if b.PerProfile != nil && !ok {
			continue
		}
		params := fields{"limit": pageSize, "sortKey": "updated_at", "sortDirection": "desc",
			"sourceKinds": []string{"cli", "vscode", "appServer", "exec", "unknown"}, "modelProviders": []string{}, "archived": q.Archived}
		if cursor != "" {
			params["cursor"] = cursor
		}
		if term := strings.TrimSpace(q.Search); term != "" {
			params["searchTerm"] = term
		}
		if !a.Owner {
			allowed := folders(acl, a, s.profile)
			if len(allowed) == 0 {
				continue
			}
			params["cwd"] = allowed
		}
		var list struct {
			Data []thread `json:"data"`
			Next string   `json:"nextCursor"`
		}
		if s.api.call(ctx, "thread/list", params, &list) != nil {
			res.Partial = true
			next.PerProfile[id] = cursor
			continue
		}
		success++
		for _, t := range list.Data {
			if row, show := s.small(t, a, acl, q.Archived); show && (a.Owner || s.atLocation(t, false)) {
				res.Rows = append(res.Rows, row)
			}
		}
		if list.Next != "" && list.Next != cursor {
			next.PerProfile[id] = list.Next
		}
	}
	if success == 0 && res.Partial {
		return failure(unavailable)
	}
	if len(next.PerProfile) > 0 {
		res.More = h.store(next)
	}
	slices.SortFunc(res.Rows, func(x, y summary) int {
		if x.Updated > y.Updated {
			return -1
		}
		if x.Updated < y.Updated {
			return 1
		}
		return strings.Compare(x.Thread, y.Thread)
	})
	return res
}
