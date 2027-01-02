// Package dot implements two opt-in channels to a personal ChatGPT dot.
// Only a one-shot mail process sees the Gmail app password. This package
// never accepts mail servers, arbitrary recipients or commands from MCP.
package dot

import (
	"bytes"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"io"
	"mime"
	"mime/quotedprintable"
	"net"
	"net/mail"
	"net/smtp"
	"regexp"
	"strings"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"
)

type envelope struct {
	Op       string   `json:"op"`
	Address  string   `json:"address"`
	Dot      string   `json:"dot"`
	Secret   string   `json:"secret"`
	Validity uint32   `json:"validity"`
	After    imap.UID `json:"after"`
	Since    int64    `json:"since"`
	ID       string   `json:"id"`
	Subject  string   `json:"subject"`
	Body     string   `json:"body"`
	ReplyTo  string   `json:"replyTo"`
	Root     string   `json:"root"`
}
type mailResult struct {
	Error    string     `json:"error,omitempty"`
	Validity uint32     `json:"validity,omitempty"`
	After    imap.UID   `json:"after,omitempty"`
	Messages []incoming `json:"messages,omitempty"`
	More     bool       `json:"more,omitempty"`
}

const imapHost = "imap.gmail.com"
const smtpHost = "smtp.gmail.com"

var gmail = regexp.MustCompile(`^[a-z0-9._+-]{1,64}@(gmail\.com|googlemail\.com)$`)
var dotmail = regexp.MustCompile(`^[a-z0-9._+-]{1,64}@([a-z0-9-]{1,63}\.)?dotmail\.com$`)
var localID = regexp.MustCompile(`^aleph-[0-9a-f]{32}@gmail\.com$`)
var messageID = regexp.MustCompile("^[A-Za-z0-9._+%=/!#$&'*?^~-]{1,220}@[A-Za-z0-9.-]{1,160}$")

func (e envelope) valid() bool {
	if !gmail.MatchString(e.Address) || !dotmail.MatchString(e.Dot) || len(e.Secret) != 16 || strings.ContainsAny(e.Secret, "\x00\r\n\t ") {
		return false
	}
	switch e.Op {
	case "verify":
		return true
	case "check":
		return e.Validity != 0 && e.Since > 0
	case "send":
		return localID.MatchString(e.ID) && len(e.Subject) > 0 && len(e.Subject) <= 384 &&
			!strings.ContainsAny(e.Subject, "\x00\r\n") && len(e.Body) <= 40000 && strings.TrimSpace(e.Body) != "" &&
			(e.ReplyTo == "" || messageID.MatchString(e.ReplyTo)) && (e.Root == "" || messageID.MatchString(e.Root))
	}
	return false
}

func (e envelope) wire(now time.Time) []byte {
	var b bytes.Buffer
	write := func(key, value string) { fmt.Fprintf(&b, "%s: %s\r\n", key, value) }
	write("From", (&mail.Address{Address: e.Address}).String())
	write("To", (&mail.Address{Address: e.Dot}).String())
	write("Date", now.Format(time.RFC1123Z))
	write("Message-ID", "<"+e.ID+">")
	if e.ReplyTo != "" {
		write("In-Reply-To", "<"+e.ReplyTo+">")
		refs := "<" + e.ReplyTo + ">"
		if e.Root != "" && e.Root != e.ReplyTo {
			refs = "<" + e.Root + "> " + refs
		}
		write("References", refs)
	}
	write("Subject", mime.QEncoding.Encode("UTF-8", e.Subject))
	write("MIME-Version", "1.0")
	write("Content-Type", "text/plain; charset=UTF-8")
	write("Content-Transfer-Encoding", "quoted-printable")
	b.WriteString("\r\n")
	q := quotedprintable.NewWriter(&b)
	_, _ = q.Write([]byte(e.Body))
	_ = q.Close()
	return b.Bytes()
}
func mailConnect(host, port string) (net.Conn, error) {
	d := &net.Dialer{Timeout: 7 * time.Second}
	c, err := tls.DialWithDialer(d, "tcp", net.JoinHostPort(host, port), &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12})
	if err == nil {
		_ = c.SetDeadline(time.Now().Add(20 * time.Second))
	}
	return c, err
}

func smtpRequest(e envelope) string {
	conn, err := mailConnect(smtpHost, "465")
	if err != nil {
		return "network"
	}
	defer conn.Close()
	c, err := smtp.NewClient(conn, smtpHost)
	if err != nil {
		return "network"
	}
	defer c.Close()
	if err = c.Auth(smtp.PlainAuth("", e.Address, e.Secret, smtpHost)); err != nil {
		return "auth"
	}
	if e.Op == "verify" {
		_ = c.Quit()
		return ""
	}
	if e.Op != "send" {
		return "invalid"
	}
	if c.Mail(e.Address) != nil || c.Rcpt(e.Dot) != nil {
		return "delivery"
	}
	w, err := c.Data()
	if err != nil {
		return "delivery"
	}
	if _, err = w.Write(e.wire(time.Now())); err != nil {
		return "uncertain"
	}
	if w.Close() != nil {
		return "uncertain"
	}
	_ = c.Quit()
	return ""
}
func receive(e envelope) mailResult {
	conn, err := mailConnect(imapHost, "993")
	if err != nil {
		return mailResult{Error: "network"}
	}
	defer conn.Close()
	c := imapclient.New(conn, nil)
	defer c.Close()
	return readInbox(e, c)
}

func readInbox(e envelope, c *imapclient.Client) mailResult {
	if c.Login(e.Address, e.Secret).Wait() != nil {
		return mailResult{Error: "auth"}
	}
	selected, err := c.Select("INBOX", &imap.SelectOptions{ReadOnly: true}).Wait()
	if err != nil || selected.UIDValidity == 0 || selected.UIDNext == 0 {
		return mailResult{Error: "imap"}
	}
	out := mailResult{Validity: selected.UIDValidity, After: selected.UIDNext - 1}
	if e.Op == "verify" || e.After == out.After && e.Validity == out.Validity {
		return out
	}
	// Only consider new messages from the configured dot. A mailbox reset
	// falls back to the date the owner connected instead of the old UID.
	criteria := &imap.SearchCriteria{Header: []imap.SearchCriteriaHeaderField{{Key: "From", Value: e.Dot}}}
	if e.Validity == out.Validity {
		if e.After > out.After {
			return mailResult{Error: "imap"}
		}
		var uids imap.UIDSet
		uids.AddRange(e.After+1, out.After)
		criteria.UID = []imap.UIDSet{uids}
	} else {
		criteria.Since = time.UnixMilli(e.Since).Add(-24 * time.Hour)
	}
	found, err := c.UIDSearch(criteria, nil).Wait()
	if err != nil {
		return mailResult{Error: "imap"}
	}
	ids := found.AllUIDs()
	if len(ids) > 12 {
		ids = ids[:12]
		out.More = true
		out.After = ids[len(ids)-1]
	}
	for _, id := range ids {
		// BODY.PEEK does not mark the user's mail as read. Authentication and
		// envelope checks are repeated on the MIME message after Gmail search.
		section := &imap.FetchItemBodySection{Peek: true, Partial: &imap.SectionPartial{Size: 1 << 20}}
		fetched, err := c.Fetch(imap.UIDSetNum(id), &imap.FetchOptions{UID: true, InternalDate: true, RFC822Size: true, BodySection: []*imap.FetchItemBodySection{section}}).Collect()
		if err != nil {
			return mailResult{Error: "imap"}
		}
		if len(fetched) != 1 || fetched[0].UID != id {
			continue
		}
		msg := fetched[0]
		if msg.InternalDate.UnixMilli() < e.Since-1000 {
			continue
		}
		if v, ok := parseMail(msg.FindBodySection(section), e.Dot, msg.InternalDate.UnixMilli()); ok {
			v.Clipped = v.Clipped || msg.RFC822Size > 1<<20
			out.Messages = append(out.Messages, v)
		}
	}
	return out
}
func executeMail(e envelope) mailResult {
	if !e.valid() {
		return mailResult{Error: "invalid"}
	}
	if e.Op != "check" {
		code := smtpRequest(e)
		if e.Op == "send" || code != "" {
			return mailResult{Error: code}
		}
	}
	return receive(e)
}

func Mail(in io.Reader, out io.Writer) {
	var e envelope
	if json.NewDecoder(io.LimitReader(in, 256<<10)).Decode(&e) != nil {
		_ = json.NewEncoder(out).Encode(mailResult{Error: "invalid"})
		return
	}
	_ = json.NewEncoder(out).Encode(executeMail(e))
}
