package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
)

type item struct {
	Type    string          `json:"type"`
	ID      string          `json:"id"`
	Text    string          `json:"text"`
	Content json.RawMessage `json:"content"`
}
type turn struct {
	ID      string `json:"id"`
	Status  string `json:"status"`
	Started int64  `json:"startedAt"`
	Ended   int64  `json:"completedAt"`
	Items   []item `json:"items"`
}
type turnPage struct {
	Data []turn `json:"data"`
	More string `json:"nextCursor"`
}

func visiblePrompt(text string) string {
	text = strings.TrimSpace(text)
	for _, tag := range []string{"INSTRUCTIONS", "environment_context", "user_instructions", "system-reminder", "in-app-browser-context", "recommended_plugins", "permissions instructions", "developer_instructions"} {
		if strings.HasPrefix(text, "<"+tag+">") || tag == "INSTRUCTIONS" && strings.HasPrefix(text, "# AGENTS.md instructions") {
			_, s, ok := strings.Cut(text, "</"+tag+">")
			if !ok {
				return ""
			}
			text = strings.TrimSpace(s)
		}
	}
	if strings.HasPrefix(text, "<user_query>") {
		text = strings.TrimSuffix(strings.TrimPrefix(text, "<user_query>"), "</user_query>")
	}
	return strings.TrimSpace(text)
}

// Use only the messages Codex presents to the person in the thread. Raw
// tool payloads, local image paths, reasoning and instructions stay local.
func (v item) present() (string, string) {
	switch v.Type {
	case "userMessage":
		var parts []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		}
		if json.Unmarshal(v.Content, &parts) != nil {
			return "", ""
		}
		var text []string
		for _, p := range parts {
			if p.Type == "text" {
				if s := visiblePrompt(p.Text); s != "" {
					text = append(text, s)
				}
			}
		}
		return "user", strings.Join(text, "\n")
	case "agentMessage":
		return "assistant", v.Text
	}
	return "", ""
}

// Codex moves a rollout when it is archived. A client with a stale list
// must not keep reading it or resume it as if it were still active. The
// path comes from the local app-server and never crosses the network.
func (s source) atLocation(t thread, archived bool) bool {
	if !filepath.IsAbs(t.Path) || !strings.HasSuffix(t.Path, "-"+t.ID+".jsonl") {
		return false
	}
	dir := "sessions"
	if archived {
		dir = "archived_sessions"
	}
	root, err := filepath.EvalSymlinks(filepath.Join(s.Home, dir))
	if err != nil {
		return false
	}
	path, err := filepath.EvalSymlinks(t.Path)
	if err != nil {
		return false
	}
	relative, err := filepath.Rel(root, path)
	if err != nil || !filepath.IsLocal(relative) {
		return false
	}
	info, err := os.Stat(path)
	return err == nil && info.Mode().IsRegular()
}

func (s source) metadata(ctx context.Context, q query, full bool) (thread, code) {
	var r struct {
		Thread thread `json:"thread"`
	}
	if err := s.api.call(ctx, "thread/read", fields{"threadId": q.Thread, "includeTurns": full}, &r); err != nil {
		if errors.Is(err, errRejected) {
			return thread{}, missing
		}
		return thread{}, unavailable
	}
	t := r.Thread
	if t.ID != q.Thread || !t.interactive() || s.projectFor(t) != q.Project || !s.atLocation(t, q.Archived) {
		return thread{}, denied
	}
	return t, ""
}

func (s source) turns(ctx context.Context, q query, before string) (turnPage, code) {
	var page turnPage
	args := fields{"threadId": q.Thread, "itemsView": "full", "sortDirection": "desc", "limit": pageSize}
	if before != "" {
		args["cursor"] = before
	}
	err := s.api.call(ctx, "thread/turns/list", args, &page)
	if err == nil {
		return page, ""
	}
	// Older app-servers implement only thread/read with includeTurns.
	if !errors.Is(err, errMethod) {
		return page, unavailable
	}
	t, c := s.metadata(ctx, q, true)
	if c != "" {
		return page, c
	}
	end := len(t.Turns)
	if before != "" {
		end = slices.IndexFunc(t.Turns, func(t turn) bool { return t.ID == before })
		if end < 0 {
			return page, expired
		}
	}
	start := max(0, end-pageSize)
	page.Data = t.Turns[start:end]
	if start > 0 {
		page.More = t.Turns[start].ID
	}
	slices.Reverse(page.Data)
	return page, ""
}

func (h *host) history(ctx context.Context, a account, s source, q query, acl rules, b bookmark) result {
	t, c := s.metadata(ctx, q, false)
	if c != "" {
		if !a.Owner && c == missing {
			c = denied
		}
		return failure(c)
	}
	if !a.Owner && !shareable(t.Cwd, s.Home) {
		return failure(denied)
	}
	page, c := s.turns(ctx, q, b.Before)
	if c != "" {
		return failure(c)
	}
	if !s.atLocation(t, q.Archived) {
		return failure(denied)
	}
	r := result{Active: t.Status.Type == "active"}
	last := ""
	if len(page.Data) > 0 {
		v := page.Data[0]
		last = v.ID + "\x00" + v.Status
		r.Active = r.Active || v.Status == "inProgress"
		r.Failed = v.Status == "failed" || t.Status.Type == "systemError"
	}
	remaining := 256 << 10
	// A byte or item limit can split a Codex page. Resume at the next
	// message on that same page before advancing its opaque cursor.
	seek, nextID := b.From, ""
walk:
	for _, v := range page.Data {
		for i := len(v.Items) - 1; i >= 0; i-- {
			it := v.Items[i]
			role, text := it.present()
			if text == "" {
				continue
			}
			id := digest(v.ID, it.ID, strconv.Itoa(i))
			if seek != "" {
				if seek != id {
					continue
				}
				seek = ""
			}
			if len(r.Messages) >= 500 || (len(text) > remaining && len(r.Messages) > 0) {
				nextID = id
				break walk
			}
			if len(text) > remaining {
				r.Clipped = true
				text = clip(text, remaining)
			}
			remaining -= len(text)
			at := v.Started
			if role == "assistant" && v.Ended != 0 {
				at = v.Ended
			}
			r.Messages = append(r.Messages, message{ID: id, Role: role, Text: text, At: at})
		}
	}
	if seek != "" {
		return failure(expired)
	}
	slices.Reverse(r.Messages)
	encoded, _ := json.Marshal(r.Messages)
	r.Revision = digest(s.ID, t.ID, q.Project, last, string(encoded), stringBool(r.Active), stringBool(r.Failed), acl.Revision)
	if q.Op == "read" && q.Revision == r.Revision && q.Cursor == "" {
		r.Messages = nil
		r.Unchanged = true
	} else if nextID != "" && q.Op == "read" {
		r.More = h.store(bookmark{Key: b.Key, Before: b.Before, From: nextID})
	} else if page.More != "" && page.More != b.Before && q.Op == "read" {
		r.More = h.store(bookmark{Key: b.Key, Before: page.More})
	}
	return r
}

func speaker(login, prompt string) string {
	return fmt.Sprintf("[%s · Aleph]\n%s", label(strings.NewReplacer("[", "", "]", "").Replace(login), 150), strings.TrimSpace(prompt))
}
