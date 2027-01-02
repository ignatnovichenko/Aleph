package main

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"time"

	"aleph.local/pool/dot"
	"tailscale.com/tsnet"
	"tailscale.com/types/logger"
)

type startup struct {
	State    string    `json:"state"`
	Profiles []profile `json:"profiles"`
}

func run(in io.Reader, out io.Writer, open func(string, string) *tsnet.Server) error {
	scan := bufio.NewScanner(in)
	scan.Buffer(make([]byte, 64<<10), 2<<20)
	var start startup
	if !scan.Scan() || json.Unmarshal(scan.Bytes(), &start) != nil || !filepath.IsAbs(start.State) {
		return os.ErrInvalid
	}
	if err := os.MkdirAll(start.State, 0700); err != nil {
		return err
	}
	path, err := filepath.EvalSymlinks(start.State)
	if err != nil || path != start.State || os.Chmod(path, 0700) != nil {
		return os.ErrPermission
	}
	raw, _ := os.Hostname()
	if _, err = exec.LookPath("codex"); err != nil {
		start.Profiles = nil
	}
	h := newHost(path, start.Profiles)
	ts := open(path, hostname(raw))
	n, err := newNetwork(ts, h)
	if err != nil {
		_ = ts.Close()
		return err
	}
	defer n.close()
	var mu sync.Mutex
	enc := json.NewEncoder(out)
	reply := func(r response) {
		mu.Lock()
		defer mu.Unlock()
		_ = enc.Encode(r)
	}
	root, cancel := context.WithCancel(context.Background())
	defer cancel()
	slots := make(chan struct{}, 48)
	for scan.Scan() {
		var r request
		if json.Unmarshal(scan.Bytes(), &r) != nil || r.ID == 0 {
			continue
		}
		select {
		case slots <- struct{}{}:
			go func() {
				defer func() { <-slots }()
				timeout := 12 * time.Second
				if r.Query.Op == "send" {
					timeout = 25 * time.Second
				}
				ctx, stop := context.WithTimeout(root, timeout)
				defer stop()
				reply(n.command(ctx, r))
			}()
		default:
			reply(response{ID: r.ID, Result: failure(busy)})
		}
	}
	return scan.Err()
}

func main() {
	log.SetOutput(io.Discard)
	if len(os.Args) == 2 && os.Args[1] == "dot-link" {
		if dot.Link(os.Stdin, os.Stdout) != nil {
			os.Exit(1)
		}
		return
	}
	if len(os.Args) == 2 && os.Args[1] == "mail" {
		dot.Mail(os.Stdin, os.Stdout)
		return
	}
	if err := run(os.Stdin, os.Stdout, func(path, name string) *tsnet.Server {
		return &tsnet.Server{Dir: path, Hostname: name, Logf: logger.Discard, UserLogf: logger.Discard}
	}); err != nil {
		os.Exit(1)
	}
}
