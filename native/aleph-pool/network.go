package main

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/netip"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"tailscale.com/client/local"
	"tailscale.com/ipn/ipnstate"
	"tailscale.com/tailcfg"
	"tailscale.com/tsnet"
)

const (
	poolPort   = "37943"
	nodePrefix = "aleph-"
)

type peer struct {
	machine
	account account
	userID  tailcfg.UserID
	address netip.Addr
}
type view struct {
	status
	self  peer
	nodes map[string]peer
	at    time.Time
}
type network struct {
	ts       *tsnet.Server
	api      *local.Client
	host     *host
	lock     sync.Mutex
	last     *view
	listener net.Listener
	incoming chan struct{}
	outgoing chan struct{}
}

var deviceName = regexp.MustCompile(`[^a-z0-9]+`)

func hostname(raw string) string {
	slug := strings.Trim(deviceName.ReplaceAllString(strings.ToLower(raw), "-"), "-")
	if slug == "" {
		slug = "computer"
	}
	return nodePrefix + clip(slug, 42)
}
func newNetwork(ts *tsnet.Server, h *host) (*network, error) {
	c, err := ts.LocalClient()
	if err != nil {
		return nil, err
	}
	ln, err := ts.Listen("tcp", ":"+poolPort)
	if err != nil {
		return nil, err
	}
	n := &network{ts: ts, api: c, host: h, listener: ln, incoming: make(chan struct{}, 64), outgoing: make(chan struct{}, 16)}
	go n.serve()
	return n, nil
}

func (n *network) close() {
	_ = n.listener.Close()
	n.host.close()
	_ = n.ts.Close()
}
func safeLogin(s string) string {
	u, err := url.Parse(s)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Host != "login.tailscale.com" || len(s) > 2048 {
		return ""
	}
	return u.String()
}
func identify(st *ipnstate.Status, ps *ipnstate.PeerStatus, self bool) (peer, bool) {
	if ps == nil || ps.ID == "" || ps.UserID == 0 || ps.Expired || ps.IsTagged() || ps.ShareeNode || ps.AltSharerUserID != 0 || len(ps.TailscaleIPs) == 0 || !strings.HasPrefix(ps.HostName, nodePrefix) {
		return peer{}, false
	}
	u, ok := st.User[ps.UserID]
	if !ok || u.ID != ps.UserID || u.LoginName == "" {
		return peer{}, false
	}
	suffix := string(st.CurrentTailnet.StableID)
	if suffix == "" {
		suffix = st.CurrentTailnet.MagicDNSSuffix
	}
	if suffix == "" {
		return peer{}, false
	}
	id := digest("user", suffix, strconv.FormatUint(uint64(u.ID), 10))
	login := label(u.LoginName, 200)
	a := account{ID: id, Login: login, Owner: ps.UserID == st.Self.UserID, Local: self}
	m := machine{ID: string(ps.ID), Name: label(strings.TrimPrefix(ps.HostName, nodePrefix), 63), Login: login, Owner: a.Owner, Local: self, Online: ps.Online || self}
	return peer{machine: m, account: a, userID: ps.UserID, address: ps.TailscaleIPs[0]}, true
}
func roster(st *ipnstate.Status) *view {
	v := &view{status: status{Phase: "connecting"}, nodes: make(map[string]peer), at: time.Now()}
	if st == nil {
		return v
	}
	switch st.BackendState {
	case "NeedsLogin", "NoState":
		v.LoginURL = safeLogin(st.AuthURL)
		if v.LoginURL != "" {
			v.Phase = "login"
		}
		return v
	case "NeedsMachineAuth":
		v.Phase = "approval"
		return v
	case "Running":
	default:
		return v
	}
	if st.Self == nil || st.CurrentTailnet == nil {
		return v
	}
	v.self, _ = identify(st, st.Self, true)
	if v.self.account.ID == "" {
		v.Phase = "unsupported"
		return v
	}
	v.nodes[v.self.ID] = v.self
	v.Machines = append(v.Machines, v.self.machine)
	seen := map[string]bool{}
	for _, ps := range st.Peer {
		p, ok := identify(st, ps, false)
		if !ok || p.ID == v.self.ID {
			continue
		}
		v.nodes[p.ID] = p
		v.Machines = append(v.Machines, p.machine)
		if !p.Owner && !seen[p.account.ID] {
			seen[p.account.ID] = true
			v.Members = append(v.Members, member{p.account.ID, p.Login})
		}
	}
	slices.SortFunc(v.Members, func(a, b member) int { return strings.Compare(a.Login, b.Login) })
	slices.SortStableFunc(v.Machines[1:], func(a, b machine) int {
		if a.Owner != b.Owner {
			if a.Owner {
				return -1
			}
			return 1
		}
		if a.Online != b.Online {
			if a.Online {
				return -1
			}
			return 1
		}
		return strings.Compare(a.Name+a.ID, b.Name+b.ID)
	})
	v.Phase = "ready"
	return v
}
func (n *network) snapshot(ctx context.Context, refresh bool) (*view, error) {
	n.lock.Lock()
	defer n.lock.Unlock()
	if !refresh && n.last != nil && time.Since(n.last.at) < 2*time.Second {
		return n.last, nil
	}
	st, err := n.api.Status(ctx)
	if err != nil {
		return nil, err
	}
	v := roster(st)
	if v.Phase == "ready" {
		if err = n.host.policy.load(v.self.account.ID); err != nil {
			return nil, err
		}
	}
	n.last = v
	return v, nil
}

func (n *network) command(ctx context.Context, r request) response {
	respond := func(res result) response { return response{ID: r.ID, Result: res} }
	op := r.Query.Op
	if op == "logout" {
		if err := n.api.Logout(ctx); err != nil {
			return respond(failure(offline))
		}
		return respond(result{})
	}
	statusOp := op == "status" || op == "team"
	v, err := n.snapshot(ctx, statusOp)
	if err != nil {
		return respond(failure(offline))
	}
	if statusOp {
		if op == "team" {
			if v.Phase != "ready" {
				return respond(failure(offline))
			}
			if c := n.host.policy.change(r, v.self.account.ID, v.Members); c != "" {
				return respond(failure(c))
			}
		}
		s := v.status
		if s.Phase == "ready" {
			p := n.host.policy.current()
			s.Teams = p.Teams
			s.ConfigRevision = p.Revision
			s.NoCodex = len(n.host.sources) == 0
		}
		return response{ID: r.ID, State: &s}
	}
	if !r.Query.valid() {
		return respond(failure(invalid))
	}
	p, ok := v.nodes[r.Host]
	if !ok || v.Phase != "ready" || !p.Online {
		return respond(failure(offline))
	}
	if p.Local {
		return respond(n.host.handle(ctx, p.account, r.Query))
	}
	return respond(n.fetch(ctx, p, r.Query))
}

// There is no host TCP listener, LAN fallback, HTTP redirect or public URL.
// The destination is taken exclusively from the tailnet map. WhoIs binds both
// directions to stable device IDs, independently of names and display email.
func (n *network) authenticate(ctx context.Context, addr net.Addr, v *view) (peer, bool) {
	w, err := n.api.WhoIs(ctx, addr.String())
	if err != nil || w == nil || w.Node == nil || w.UserProfile == nil || w.Node.IsTagged() || w.Node.Sharer != 0 || w.Node.User != w.UserProfile.ID || w.Node.User == 0 {
		return peer{}, false
	}
	p, ok := v.nodes[string(w.Node.StableID)]
	return p, ok && !p.Local && p.Login == label(w.UserProfile.LoginName, 200) && p.userID == w.Node.User
}

func (n *network) serve() {
	for {
		conn, err := n.listener.Accept()
		if err != nil {
			return
		}
		select {
		case n.incoming <- struct{}{}:
			go func() {
				defer func() { <-n.incoming; conn.Close() }()
				n.answer(conn)
			}()
		default:
			conn.Close()
		}
	}
}
func (n *network) answer(c net.Conn) {
	ctx, cancel := context.WithTimeout(context.Background(), 22*time.Second)
	defer cancel()
	_ = c.SetDeadline(time.Now().Add(24 * time.Second))
	v, err := n.snapshot(ctx, false)
	if err != nil || v.Phase != "ready" {
		return
	}
	p, ok := n.authenticate(ctx, c.RemoteAddr(), v)
	if !ok {
		return
	}
	var q query
	if readJSON(c, maxRequest, &q) != nil {
		return
	}
	// Team configuration, profiles, device login and arbitrary CLI commands
	// have no representation in the private wire protocol.
	if !q.valid() {
		_ = writeJSON(c, maxResponse, failure(invalid))
		return
	}
	_ = writeJSON(c, maxResponse, n.host.handle(ctx, p.account, q))
}
func (n *network) fetch(ctx context.Context, p peer, q query) result {
	select {
	case n.outgoing <- struct{}{}:
		defer func() { <-n.outgoing }()
	case <-ctx.Done():
		return failure(offline)
	}
	r := n.exchange(ctx, p, q)
	// Enrollment and path changes can temporarily make a valid peer
	// unreachable. Only retry reads. A send may already have reached Codex.
	if r.Error == offline && (q.Op == "list" || q.Op == "read") {
		select {
		case <-ctx.Done():
		case <-time.After(150 * time.Millisecond):
			return n.exchange(ctx, p, q)
		}
	}
	return r
}
func (n *network) exchange(ctx context.Context, p peer, q query) result {
	dial, stop := context.WithTimeout(ctx, 3500*time.Millisecond)
	defer stop()
	c, err := n.ts.Dial(dial, "tcp", net.JoinHostPort(p.address.String(), poolPort))
	if err != nil {
		return failure(offline)
	}
	defer c.Close()
	v, err := n.snapshot(ctx, false)
	if err != nil {
		return failure(offline)
	}
	live, ok := n.authenticate(ctx, c.RemoteAddr(), v)
	if !ok || live.ID != p.ID || live.account.ID != p.account.ID {
		return failure(denied)
	}
	if limit, ok := ctx.Deadline(); ok {
		_ = c.SetDeadline(limit)
	}
	if writeJSON(c, maxRequest, q) != nil {
		return failure(offline)
	}
	var r result
	if readJSON(c, maxResponse, &r) != nil {
		if q.Op == "send" {
			return failure(uncertain)
		}
		return failure(offline)
	}
	return validateRemote(q, r)
}

func writeJSON(w io.Writer, limit int, v any) error {
	data, err := json.Marshal(v)
	if err != nil || len(data) > limit {
		return errors.New("invalid message")
	}
	var head [4]byte
	binary.BigEndian.PutUint32(head[:], uint32(len(data)))
	_, err = w.Write(append(head[:], data...))
	return err
}
func readJSON(r io.Reader, limit int, v any) error {
	var head [4]byte
	if _, err := io.ReadFull(r, head[:]); err != nil {
		return err
	}
	size := int(binary.BigEndian.Uint32(head[:]))
	if size < 2 || size > limit {
		return errors.New("invalid length")
	}
	data := make([]byte, size)
	if _, err := io.ReadFull(r, data); err != nil {
		return err
	}
	return json.Unmarshal(data, v)
}
func validateRemote(q query, r result) result {
	switch r.Error {
	case "":
	case denied, offline, missing, uncertain, invalid, busy, changed, unavailable, expired:
		return failure(r.Error)
	default:
		return failure(invalid)
	}
	if r.More != "" && !hexID.MatchString(r.More) {
		return failure(invalid)
	}
	if len(r.Rows) > 1024 || len(r.Messages) > 500 {
		return failure(invalid)
	}
	for i := range r.Rows {
		s := &r.Rows[i]
		if s.Updated < 0 || s.Updated > 253402300799 || q.Op != "list" || !uuid.MatchString(s.Thread) || !hexID.MatchString(s.Project) || !hexID.MatchString(s.Profile) {
			return failure(invalid)
		}
		s.LocalFolder = ""
		s.Title = label(s.Title, 240)
		s.ProfileName = label(s.ProfileName, 160)
		s.Folder = label(s.Folder, 160)
		if len(s.Groups) > 128 {
			return failure(invalid)
		}
		for i, name := range s.Groups {
			s.Groups[i] = label(name, 100)
		}
	}
	for _, m := range r.Messages {
		if m.At < 0 || m.At > 253402300799999 || q.Op != "read" || !hexID.MatchString(m.ID) || (m.Role != "user" && m.Role != "assistant") {
			return failure(invalid)
		}
	}
	if (q.Op == "list" || q.Op == "read") && !hexID.MatchString(r.Revision) {
		return failure(invalid)
	}
	return r
}
