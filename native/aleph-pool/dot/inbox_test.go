package dot

import (
	"fmt"
	"net"
	"strings"
	"testing"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"
	"github.com/emersion/go-imap/v2/imapserver"
	"github.com/emersion/go-imap/v2/imapserver/imapmemserver"
)

// Real IMAP framing and UID pagination over a private loopback mailbox.
func TestReadOnlyInbox(t *testing.T) {
	e := envelope{Address: "owner@example.test", Dot: "demo@dotmail.com", Secret: "memory-only", Since: time.Now().Add(-time.Minute).UnixMilli(), Op: "verify"}
	memory := imapmemserver.New()
	user := imapmemserver.NewUser(e.Address, e.Secret)
	if err := user.Create("INBOX", nil); err != nil {
		t.Fatal(err)
	}
	memory.AddUser(user)
	srv := imapserver.New(&imapserver.Options{NewSession: func(*imapserver.Conn) (imapserver.Session, *imapserver.GreetingData, error) {
		return memory.NewSession(), nil, nil
	}, InsecureAuth: true})
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()
	defer ln.Close()
	go srv.Serve(ln)
	next := func() mailResult {
		t.Helper()
		conn, err := net.DialTimeout("tcp4", ln.Addr().String(), time.Second)
		if err != nil {
			t.Fatal(err)
		}
		_ = conn.SetDeadline(time.Now().Add(5 * time.Second))
		c := imapclient.New(conn, nil)
		defer c.Close()
		got := readInbox(e, c)
		if got.Error != "" {
			t.Fatal(got.Error)
		}
		e.Op = "check"
		e.After = got.After
		e.Validity = got.Validity
		return got
	}
	add := func(id int, from string) {
		t.Helper()
		raw := fmt.Sprintf("From: %s\r\nMessage-ID: <message%d@example.test>\r\nSubject: sample %d\r\nAuthentication-Results: mx.google.com; dmarc=pass header.from=dotmail.com\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nHello %d\r\n", from, id, id, id)
		if _, err := user.Append("INBOX", strings.NewReader(raw), &imap.AppendOptions{Time: time.Now()}); err != nil {
			t.Fatal(err)
		}
	}
	add(0, e.Dot)
	if x := next(); len(x.Messages) != 0 || x.After != 1 {
		t.Fatal(x)
	}
	add(1, "other@example.test")
	for i := 2; i <= 14; i++ {
		add(i, e.Dot)
	}
	if x := next(); len(x.Messages) != 12 || !x.More || x.Messages[0].Text != "Hello 2" || !x.Messages[0].Verified {
		t.Fatalf("first page %d more=%v offset=%d", len(x.Messages), x.More, x.After)
	}
	if x := next(); len(x.Messages) != 1 || x.More || x.Messages[0].Text != "Hello 14" {
		t.Fatal(x)
	}
	if x := next(); len(x.Messages) != 0 {
		t.Fatal("duplicate mail")
	}
	summary, err := user.Status("INBOX", &imap.StatusOptions{NumUnseen: true})
	if err != nil || summary.NumUnseen == nil || *summary.NumUnseen != 15 {
		t.Fatal("read flags changed")
	}
}
