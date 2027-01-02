package dot

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sync/atomic"
	"time"

	"tailscale.com/tsnet"
	"tailscale.com/types/logger"
)

func lowerID() string { var b [6]byte; rand.Read(b[:]); return hex.EncodeToString(b[:]) }

type linkInput struct {
	ID    uint64 `json:"id"`
	Op    string `json:"op"`
	Entry entry  `json:"entry"`
}
type linkState struct {
	Phase     string  `json:"phase"`
	LoginURL  string  `json:"loginURL,omitempty"`
	Endpoint  string  `json:"endpoint,omitempty"`
	Pin       string  `json:"pin,omitempty"`
	Paired    bool    `json:"paired,omitempty"`
	Published bool    `json:"published,omitempty"`
	Items     []entry `json:"items,omitempty"`
	Inbox     []entry `json:"inbox,omitempty"`
}
type linkReply struct {
	ID     uint64 `json:"id"`
	Result struct {
		Link  linkState `json:"link"`
		Error string    `json:"error,omitempty"`
	} `json:"result"`
}

type link struct {
	server      *tsnet.Server
	listener    *http.Server
	auth        *access
	shelf       shelf
	failed      atomic.Bool
	needsFunnel bool
}

var certDomain = regexp.MustCompile(`^[a-z0-9-]+(?:\.[a-z0-9-]+)+\.ts\.net$`)

func (l *link) state(op string) linkState {
	if l.failed.Load() {
		return linkState{Phase: "failed"}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
	defer cancel()
	api, err := l.server.LocalClient()
	if err != nil {
		return linkState{Phase: "failed"}
	}
	st, err := api.Status(ctx)
	if err != nil {
		return linkState{Phase: "failed"}
	}
	s := linkState{Phase: "connecting"}
	if st.BackendState != "Running" {
		if st.BackendState == "NeedsMachineAuth" {
			s.Phase = "approval"
		}
		if u, e := url.Parse(st.AuthURL); e == nil && u.Scheme == "https" && u.Host == "login.tailscale.com" && u.User == nil {
			s.Phase = "login"
			s.LoginURL = u.String()
		}
		return s
	}
	s.Phase = "ready"
	if l.needsFunnel {
		s.Phase = "funnel"
	}
	if l.auth == nil && op == "publish" {
		if len(st.CertDomains) == 0 || !certDomain.MatchString(st.CertDomains[0]) {
			s.Phase = "funnel"
			l.needsFunnel = true
			return s
		}
		ln, err := l.server.ListenFunnel("tcp", ":443", tsnet.FunnelOnly())
		if err != nil {
			s.Phase = "funnel"
			l.needsFunnel = true
			return s
		}
		l.needsFunnel = false
		l.auth = newAccess("https://" + st.CertDomains[0])
		l.listener = &http.Server{Handler: l.auth.handler(l.shelf.tools()), ReadHeaderTimeout: 6 * time.Second, ReadTimeout: 12 * time.Second, WriteTimeout: 12 * time.Second, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 32 << 10}
		go func() {
			if err := l.listener.Serve(ln); err != nil && err != http.ErrServerClosed {
				l.failed.Store(true)
			}
		}()
	}
	if l.auth != nil {
		s.Phase = "published"
		s.Endpoint = l.auth.origin + "/mcp"
		s.Pin, s.Paired = l.auth.pairing(false)
	}
	s.Items, s.Inbox = l.shelf.list()
	return s
}

func (l *link) command(input linkInput) linkReply {
	r := linkReply{ID: input.ID}
	switch input.Op {
	case "status", "publish":
	case "rotate":
		// Revocation is local. Never leave a valid token behind when the
		// private network or listener is temporarily unavailable.
		if l.auth != nil {
			l.auth.pairing(true)
		}
	case "share":
		it := input.Entry
		if !l.shelf.add(it.Kind, it.Title, it.Text) {
			r.Result.Error = "invalid"
		}
	case "remove":
		l.shelf.remove(input.Entry.ID)
	default:
		r.Result.Error = "invalid"
	}
	r.Result.Link = l.state(input.Op)
	// A temporary loss of connectivity does not revoke a published grant.
	if l.auth != nil {
		r.Result.Link.Published = true
		if r.Result.Link.Phase != "published" {
			_, r.Result.Link.Inbox = l.shelf.list()
		}
	}
	return r
}

// Separate identity, state directory and listener from the private pool.
// Signing in alone does not publish an endpoint. Only an explicit Publish
// action in this desktop session can open a Funnel.
func Link(in io.Reader, out io.Writer) error {
	lines := bufio.NewScanner(in)
	lines.Buffer(make([]byte, 64<<10), 512<<10)
	var setup struct {
		State string `json:"state"`
	}
	if !lines.Scan() || json.Unmarshal(lines.Bytes(), &setup) != nil {
		return os.ErrInvalid
	}
	dir := setup.State
	if !filepath.IsAbs(dir) || os.MkdirAll(dir, 0700) != nil {
		return os.ErrInvalid
	}
	if path, e := filepath.EvalSymlinks(dir); e != nil || path != dir || os.Chmod(dir, 0700) != nil {
		return os.ErrPermission
	}
	marker := filepath.Join(dir, "device-name")
	name, err := os.ReadFile(marker)
	if os.IsNotExist(err) {
		name = []byte("dot-link-" + lowerID())
		if err = os.WriteFile(marker, name, 0600); err != nil {
			return err
		}
	} else if err != nil {
		return err
	}
	if !regexp.MustCompile(`^dot-link-[a-z0-9]{12}$`).Match(name) {
		return os.ErrInvalid
	}
	l := &link{server: &tsnet.Server{Dir: dir, Hostname: string(name), Logf: logger.Discard, UserLogf: logger.Discard}}
	if err := l.server.Start(); err != nil {
		return err
	}
	defer l.server.Close()
	defer func() {
		if l.listener != nil {
			_ = l.listener.Close()
		}
	}()
	enc := json.NewEncoder(out)
	for lines.Scan() {
		var r linkInput
		if json.Unmarshal(lines.Bytes(), &r) != nil || r.ID == 0 {
			continue
		}
		if err := enc.Encode(l.command(r)); err != nil {
			return err
		}
	}
	return lines.Err()
}
