// Aleph's device pool runs as a child of the desktop application. Only its
// authenticated private-network handler can reach the Codex adapter remotely.
package main

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"path/filepath"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	maxRequest  = 80 << 10
	maxResponse = 2 << 20
	maxPrompt   = 32000
	pageSize    = 32
)

type code string

const (
	invalid     code = "invalid"
	denied      code = "denied"
	offline     code = "offline"
	busy        code = "busy"
	changed     code = "changed"
	unavailable code = "unavailable"
	missing     code = "missing"
	uncertain   code = "uncertain"
	expired     code = "expired"
)

func failure(c code) result { return result{Error: c} }

// request and response are local IPC only. In particular identity, team
// management, Tailscale login and arbitrary destinations never cross the wire.
type request struct {
	ID             uint64 `json:"id"`
	Host           string `json:"host"`
	Query          query  `json:"query"`
	Team           *team  `json:"team,omitempty"`
	Remove         string `json:"remove,omitempty"`
	ConfigRevision string `json:"configRevision,omitempty"`
}
type response struct {
	ID     uint64  `json:"id"`
	State  *status `json:"state,omitempty"`
	Result result  `json:"result"`
}

type query struct {
	Op       string `json:"op"`
	Profile  string `json:"profile,omitempty"`
	Thread   string `json:"thread,omitempty"`
	Project  string `json:"project,omitempty"`
	Archived bool   `json:"archived,omitempty"`
	Search   string `json:"search,omitempty"`
	Cursor   string `json:"cursor,omitempty"`
	Revision string `json:"revision,omitempty"`
	Prompt   string `json:"prompt,omitempty"`
	Nonce    string `json:"nonce,omitempty"`
}

type result struct {
	Error     code      `json:"error,omitempty"`
	Rows      []summary `json:"rows,omitempty"`
	More      string    `json:"more,omitempty"`
	Partial   bool      `json:"partial,omitempty"`
	Messages  []message `json:"messages,omitempty"`
	Revision  string    `json:"revision,omitempty"`
	Active    bool      `json:"active,omitempty"`
	Failed    bool      `json:"failed,omitempty"`
	ReadOnly  bool      `json:"readOnly,omitempty"`
	Unchanged bool      `json:"unchanged,omitempty"`
	Clipped   bool      `json:"clipped,omitempty"`
}

type summary struct {
	Profile     string   `json:"profile"`
	ProfileName string   `json:"profileName"`
	Thread      string   `json:"thread"`
	Title       string   `json:"title"`
	Project     string   `json:"project"`
	Folder      string   `json:"folder"`
	LocalFolder string   `json:"localFolder,omitempty"`
	Updated     int64    `json:"updated"`
	Active      bool     `json:"active,omitempty"`
	ReadOnly    bool     `json:"readOnly,omitempty"`
	Groups      []string `json:"groups,omitempty"`
}
type message struct {
	ID   string `json:"id"`
	Role string `json:"role"`
	Text string `json:"text"`
	At   int64  `json:"at,omitempty"`
}
type machine struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Login  string `json:"login"`
	Owner  bool   `json:"owner"`
	Local  bool   `json:"local"`
	Online bool   `json:"online"`
}
type member struct {
	ID    string `json:"id"`
	Login string `json:"login"`
}
type grant struct {
	member
	Write bool `json:"write"`
}
type project struct {
	Profile     string `json:"profile"`
	ID          string `json:"id"`
	Folder      string `json:"folder"`
	ProfileName string `json:"profileName"`
}
type team struct {
	ID       string    `json:"id"`
	Name     string    `json:"name"`
	Members  []grant   `json:"members"`
	Projects []project `json:"projects"`
}
type status struct {
	Phase          string    `json:"phase"`
	LoginURL       string    `json:"loginURL,omitempty"`
	Machines       []machine `json:"machines,omitempty"`
	Members        []member  `json:"members,omitempty"`
	Teams          []team    `json:"teams,omitempty"`
	ConfigRevision string    `json:"configRevision,omitempty"`
	NoCodex        bool      `json:"noCodex,omitempty"`
}
type account struct {
	ID    string
	Login string
	Owner bool
	Local bool
}

var (
	hexID = regexp.MustCompile(`^[0-9a-f]{24,64}$`)
	uuid  = regexp.MustCompile(`^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$`)
)

func randomID() string {
	var b [16]byte
	rand.Read(b[:])
	return hex.EncodeToString(b[:])
}
func digest(values ...string) string {
	h := sha256.Sum256([]byte(strings.Join(values, "\x00")))
	return hex.EncodeToString(h[:16])
}
func clip(s string, max int) string {
	if len(s) <= max {
		return s
	}
	for max > 0 && !utf8.RuneStart(s[max]) {
		max--
	}
	return s[:max]
}
func label(s string, max int) string {
	return clip(strings.Join(strings.Fields(strings.Map(func(r rune) rune {
		if unicode.Is(unicode.Cf, r) || unicode.IsControl(r) {
			return ' '
		}
		return r
	}, s)), " "), max)
}
func (q query) valid() bool {
	if len(q.Search) > 500 || (q.Cursor != "" && !hexID.MatchString(q.Cursor)) || (q.Revision != "" && !hexID.MatchString(q.Revision)) {
		return false
	}
	switch q.Op {
	case "list":
		return q.Prompt == ""
	case "read", "send":
		if !hexID.MatchString(q.Profile) || !uuid.MatchString(q.Thread) || !hexID.MatchString(q.Project) {
			return false
		}
		if q.Op == "read" {
			return q.Prompt == ""
		}
		return q.Cursor == "" && !q.Archived && q.Revision != "" && uuid.MatchString(q.Nonce) && len(q.Prompt) <= maxPrompt && strings.TrimSpace(q.Prompt) != ""
	}
	return false
}
func (p profile) projectFor(t thread) string {
	if !filepath.IsAbs(t.Cwd) || strings.ContainsRune(t.Cwd, 0) {
		return ""
	}
	return digest("project1", p.ID, filepath.Clean(t.Cwd), t.ProjectID)
}
func (p profile) small(t thread, viewer account, acl rules, archived bool) (summary, bool) {
	if !t.interactive() {
		return summary{}, false
	}
	id := p.projectFor(t)
	role, groups := acl.permission(viewer, id)
	if id == "" || role == hidden || (!viewer.Owner && archived) {
		return summary{}, false
	}
	title := label(t.Name, 240)
	if title == "" {
		title = label(visiblePrompt(t.Preview), 240)
	}
	row := summary{Profile: p.ID, Thread: t.ID, Project: id, Folder: label(filepath.Base(t.Cwd), 160), Title: title,
		Updated: t.Updated, Active: t.Status.Type == "active", ReadOnly: role != write || archived, Groups: groups}
	if viewer.Owner {
		row.ProfileName = p.Name
	}
	if viewer.Local && shareable(t.Cwd, p.Home) && !archived {
		row.LocalFolder = t.Cwd
	}
	return row, true
}
