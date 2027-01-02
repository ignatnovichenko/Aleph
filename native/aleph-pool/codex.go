package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"sync"
	"sync/atomic"
	"time"
)

// Codex owns its authentication, session files, database and turn lifecycle.
// No network command passes paths, flags, model overrides or an RPC method.
type profile struct {
	ID   string `json:"id"`
	Home string `json:"home"`
	Name string `json:"name"`
}
type provider interface {
	call(context.Context, string, fields, any) error
	close()
}
type fields = map[string]any

type client struct {
	home    string
	mu      sync.Mutex
	current *rpc
	closed  bool
}

type rpc struct {
	cmd     *exec.Cmd
	stdin   io.WriteCloser
	done    chan struct{}
	stopped atomic.Bool
	writes  sync.Mutex
	mu      sync.Mutex
	pending map[string]chan reply
	next    uint64
}

type reply struct {
	Method string          `json:"method"`
	ID     json.RawMessage `json:"id"`
	Result json.RawMessage `json:"result"`
	Error  *struct {
		Code int `json:"code"`
	} `json:"error"`
}

var (
	errUnavailable = errors.New("Codex is unavailable")
	errMethod      = errors.New("method not supported")
	errRejected    = errors.New("Codex declined the request")
)

func (c *client) open(ctx context.Context) (*rpc, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.closed {
		return nil, os.ErrClosed
	}
	if c.current != nil && !c.current.stopped.Load() {
		return c.current, nil
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	// Use the host's normal Codex binary and one of the local desktop's
	// validated profiles. Never run in a caller-supplied working directory.
	resolved, err := filepath.EvalSymlinks(c.home)
	if err != nil || resolved != c.home {
		return nil, errUnavailable
	}
	cmd := exec.Command("codex", "app-server", "--listen", "stdio://")
	cmd.Dir, _ = os.UserHomeDir()
	cmd.Env = append(os.Environ(), "CODEX_HOME="+c.home)
	cmd.WaitDelay = 2 * time.Second
	out, err := cmd.StdoutPipe()
	if err != nil {
		return nil, errUnavailable
	}
	in, err := cmd.StdinPipe()
	if err != nil {
		out.Close()
		return nil, errUnavailable
	}
	if err = cmd.Start(); err != nil {
		return nil, errUnavailable
	}
	r := &rpc{cmd: cmd, stdin: in, done: make(chan struct{}), pending: make(map[string]chan reply)}
	go r.receive(out)
	var init struct {
		UserAgent string `json:"userAgent"`
	}
	if r.call(ctx, "initialize", fields{"clientInfo": fields{"name": "aleph_pool", "title": "Aleph", "version": "1.0.0"}, "capabilities": fields{"experimentalApi": true}}, &init) != nil || init.UserAgent == "" || r.emit(fields{"method": "initialized", "params": fields{}}) != nil {
		r.close()
		return nil, errUnavailable
	}
	c.current = r
	return r, nil
}

func (c *client) call(ctx context.Context, method string, params fields, out any) error {
	r, err := c.open(ctx)
	if err != nil {
		return err
	}
	return r.call(ctx, method, params, out)
}

func (c *client) close() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.closed = true
	if c.current != nil {
		c.current.close()
	}
}
func (r *rpc) close() {
	if r.stopped.Swap(true) {
		return
	}
	close(r.done)
	r.stdin.Close()
	// Closing stdin lets the server finish persisting any completed turn.
	time.AfterFunc(2500*time.Millisecond, func() { _ = r.cmd.Process.Kill() })
}
func (r *rpc) emit(data fields) error {
	b, err := json.Marshal(data)
	if err != nil {
		return err
	}
	r.writes.Lock()
	defer r.writes.Unlock()
	if r.stopped.Load() {
		return errUnavailable
	}
	timer := time.AfterFunc(4*time.Second, func() { r.close() })
	_, err = r.stdin.Write(append(b, '\n'))
	timer.Stop()
	return err
}
func (r *rpc) receive(out io.ReadCloser) {
	defer func() { r.close(); out.Close(); _ = r.cmd.Wait() }()
	scan := bufio.NewScanner(out)
	scan.Buffer(make([]byte, 64<<10), 64<<20)
	for scan.Scan() {
		var rec reply
		if json.Unmarshal(scan.Bytes(), &rec) != nil || len(rec.ID) == 0 {
			continue
		}
		if rec.Method != "" {
			// Never auto-approve a command, elevation, file change or elicitation.
			if r.emit(fields{"id": rec.ID, "error": fields{"code": -32601, "message": "Unavailable in shared chat"}}) != nil {
				return
			}
			continue
		}
		r.mu.Lock()
		ch := r.pending[string(rec.ID)]
		delete(r.pending, string(rec.ID))
		r.mu.Unlock()
		if ch != nil {
			ch <- rec
		}
	}
}

func (r *rpc) call(ctx context.Context, m string, p fields, v any) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	ch := make(chan reply, 1)
	r.mu.Lock()
	r.next++
	id := r.next
	key := strconv.FormatUint(id, 10)
	r.pending[key] = ch
	r.mu.Unlock()
	defer func() {
		r.mu.Lock()
		delete(r.pending, key)
		r.mu.Unlock()
	}()
	if err := r.emit(fields{"id": id, "method": m, "params": p}); err != nil {
		return errUnavailable
	}
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-r.done:
		return errUnavailable
	case rec := <-ch:
		if rec.Error != nil {
			if rec.Error.Code == -32601 {
				return errMethod
			}
			return errRejected
		}
		if len(rec.Result) == 0 {
			return errUnavailable
		}
		if v == nil {
			return nil
		}
		return json.Unmarshal(rec.Result, v)
	}
}
