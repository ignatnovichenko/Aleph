package main

import (
	"context"
	"errors"
	"regexp"
	"time"
)

// Multiple devices may read the same branch. Only one turn can start against
// a revision. A timed-out submit is never replayed on reconnect.
type receipt struct {
	token   string
	outcome code
	at      time.Time
}

func (h *host) reserve(threadID, requestID, token string) (bool, code) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if prior, ok := h.receipts[requestID]; ok {
		if prior.token != token {
			return false, changed
		}
		return false, prior.outcome
	}
	if h.sending[threadID] {
		return false, busy
	}
	now := time.Now()
	if len(h.receipts) >= 4096 {
		for k, v := range h.receipts {
			if now.Sub(v.at) > time.Hour {
				delete(h.receipts, k)
			}
		}
		if len(h.receipts) >= 4096 {
			return false, busy
		}
	}
	h.sending[threadID] = true
	h.receipts[requestID] = receipt{token: token, outcome: busy, at: now}
	return true, ""
}
func (h *host) release(id string) { h.mu.Lock(); delete(h.sending, id); h.mu.Unlock() }

var serverName = regexp.MustCompile(`^[a-zA-Z0-9_-]+$`)

func (s source) resume(ctx context.Context, t thread) code {
	var cfg struct {
		Config struct {
			Servers map[string]any `json:"mcp_servers"`
		} `json:"config"`
	}
	if s.api.call(ctx, "config/read", fields{"cwd": t.Cwd}, &cfg) != nil {
		return unavailable
	}
	// Shared prompts are text-only. Do not opt another account into execution
	// of host tools, plugins or hooks. The owner uses Codex locally for actions.
	settings := fields{"web_search": "disabled", "mcp_servers": fields{}, "agents.max_threads": 1, "agents.max_depth": 0}
	for _, f := range []string{"shell_tool", "unified_exec", "multi_agent", "multi_agent_v2", "apps", "plugins", "hooks", "memories", "browser_use", "computer_use", "js_repl", "code_mode", "view_image", "goals", "image_generation", "agent_message_board", "default_mode_request_user_input"} {
		settings["features."+f] = false
	}
	for name := range cfg.Config.Servers {
		if !serverName.MatchString(name) {
			return unavailable
		}
		settings["mcp_servers."+name+".enabled"] = false
	}
	var resumed struct {
		Thread  thread `json:"thread"`
		Sandbox struct {
			Type    string `json:"type"`
			Network bool   `json:"networkAccess"`
		} `json:"sandbox"`
		Policy string `json:"approvalPolicy"`
	}
	args := fields{"threadId": t.ID, "approvalPolicy": "on-request", "sandbox": "read-only", "excludeTurns": true, "config": settings}
	if s.api.call(ctx, "thread/resume", args, &resumed) != nil {
		return unavailable
	}
	if resumed.Thread.ID != t.ID || s.projectFor(resumed.Thread) != s.projectFor(t) || !resumed.Thread.interactive() ||
		resumed.Policy != "on-request" || resumed.Sandbox.Type != "readOnly" || resumed.Sandbox.Network {
		return denied
	}
	if resumed.Thread.Status.Type == "active" {
		return busy
	}
	return ""
}

func (h *host) send(ctx context.Context, a account, s source, q query, acl rules) (out result) {
	threadID := digest(s.ID, q.Thread)
	requestID := digest(a.ID, q.Nonce)
	token := digest(threadID, q.Revision, q.Prompt, q.Project)
	if ok, c := h.reserve(threadID, requestID, token); !ok {
		return failure(c)
	}
	watch := false
	defer func() {
		h.mu.Lock()
		v := h.receipts[requestID]
		v.outcome = out.Error
		h.receipts[requestID] = v
		h.mu.Unlock()
		if watch {
			go h.watchTurn(threadID, s, q)
		} else {
			h.release(threadID)
		}
	}()
	current := h.history(ctx, a, s, q, acl, bookmark{})
	if current.Error != "" {
		return current
	}
	if current.Active {
		return failure(busy)
	}
	if current.Revision != q.Revision {
		return failure(changed)
	}
	t, c := s.metadata(ctx, q, false)
	if c != "" {
		return failure(c)
	}
	if c = s.resume(ctx, t); c != "" {
		return failure(c)
	}
	// A local CLI or a second window could have appended to the rollout
	// during resume. Compare again against the version the writer saw.
	live := h.history(ctx, a, s, q, acl, bookmark{})
	if live.Error != "" {
		return live
	}
	if live.Active {
		return failure(busy)
	}
	if live.Revision != q.Revision {
		return failure(changed)
	}
	if ctx.Err() != nil {
		return failure(offline)
	}
	prompt := q.Prompt
	if !a.Owner || len(tGroups(acl, a, q.Project)) != 0 {
		prompt = speaker(a.Login, prompt)
	}
	params := fields{
		"threadId": q.Thread, "clientUserMessageId": q.Nonce,
		"input":          []fields{{"type": "text", "text": prompt, "text_elements": []any{}}},
		"approvalPolicy": "on-request",
		"sandboxPolicy":  fields{"type": "readOnly", "networkAccess": false},
	}
	var response struct {
		Turn turn `json:"turn"`
	}
	// Linearize grant revocation and dispatch. A successful revocation bars
	// the next turn, including one that was still waiting for Codex to resume.
	h.policy.mu.RLock()
	if h.policy.r.Revision != acl.Revision || !s.atLocation(t, false) {
		h.policy.mu.RUnlock()
		return failure(denied)
	}
	err := s.api.call(ctx, "turn/start", params, &response)
	h.policy.mu.RUnlock()
	if errors.Is(err, errRejected) || errors.Is(err, errMethod) {
		return failure(unavailable)
	}
	watch = true
	if err != nil || response.Turn.ID == "" {
		return failure(uncertain)
	}
	return result{Active: true}
}
func tGroups(acl rules, a account, id string) []string {
	_, groups := acl.permission(a, id)
	return groups
}

// A turn keeps its app-server subscription until Codex has persisted it.
// Unsubscribing then allows changes from an independent CLI to be observed.
func (h *host) watchTurn(key string, s source, q query) {
	defer h.release(key)
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Hour)
	defer cancel()
	for {
		select {
		case <-ctx.Done():
			return
		case <-time.After(1500 * time.Millisecond):
		}
		c, stop := context.WithTimeout(ctx, 6*time.Second)
		t, err := s.metadata(c, q, false)
		stop()
		if err != "" {
			return
		}
		if t.Status.Type != "active" {
			c, stop = context.WithTimeout(ctx, 5*time.Second)
			_ = s.api.call(c, "thread/unsubscribe", fields{"threadId": q.Thread}, nil)
			stop()
			return
		}
	}
}
