package dot

import (
	"bytes"
	"io"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/emersion/go-message/mail"
	"golang.org/x/net/html"
)

type incoming struct {
	ID       string   `json:"id"`
	Refs     []string `json:"refs"`
	Subject  string   `json:"subject"`
	Text     string   `json:"text"`
	At       int64    `json:"at"`
	Verified bool     `json:"verified"`
	Clipped  bool     `json:"clipped"`
}

func safeText(s string, limit int) string {
	text := strings.Map(func(r rune) rune {
		if r != '\n' && r != '\t' && (unicode.IsControl(r) || unicode.Is(unicode.Cf, r)) {
			return -1
		}
		return r
	}, s)
	if len(text) > limit {
		for limit > 0 && !utf8.RuneStart(text[limit]) {
			limit--
		}
		text = text[:limit]
	}
	return strings.TrimSpace(text)
}

func htmlText(r io.Reader) string {
	z := html.NewTokenizer(r)
	b := strings.Builder{}
	skip := ""
	for b.Len() < 64000 {
		token := z.Next()
		if token == html.ErrorToken {
			break
		}
		if token == html.StartTagToken || token == html.EndTagToken {
			n, _ := z.TagName()
			tag := string(n)
			if token == html.EndTagToken && tag == skip {
				skip = ""
				continue
			}
			if skip != "" {
				continue
			}
			switch tag {
			case "style", "script", "head", "noscript", "blockquote":
				if token == html.StartTagToken {
					skip = tag
				}
			case "p", "li", "br", "div", "tr", "h1", "h2", "h3":
				b.WriteByte('\n')
			}
		} else if token == html.TextToken && skip == "" {
			b.Write(z.Text())
		}
	}
	return b.String()
}

var authenticated = regexp.MustCompile(`(?i)(?:^|;)\s*dmarc=pass\b[^;]*\bheader\.from=([a-z0-9.-]+)(?:\s|;|$)`)

func parseMail(raw []byte, from string, at int64) (incoming, bool) {
	var result incoming
	r, err := mail.CreateReader(bytes.NewReader(raw))
	if err != nil {
		return result, false
	}
	defer r.Close()
	senders, err := r.Header.AddressList("From")
	if err != nil || len(senders) != 1 || !strings.EqualFold(senders[0].Address, from) {
		return result, false
	}
	id, err := r.Header.MessageID()
	if err != nil || !messageID.MatchString(id) {
		return result, false
	}
	result.ID = id
	result.At = at
	auth := strings.ToLower(strings.TrimSpace(r.Header.Get("Authentication-Results")))
	if strings.HasPrefix(auth, "mx.google.com;") {
		matched := authenticated.FindStringSubmatch(auth)
		_, domain, _ := strings.Cut(from, "@")
		result.Verified = len(matched) == 2 && matched[1] == domain
	}
	title, _ := r.Header.Subject()
	result.Subject = safeText(strings.Join(strings.Fields(title), " "), 340)
	for _, key := range []string{"In-Reply-To", "References"} {
		refs, _ := r.Header.MsgIDList(key)
		for _, ref := range refs {
			if messageID.MatchString(ref) && len(result.Refs) < 64 {
				result.Refs = append(result.Refs, ref)
			}
		}
	}
	var fallback string
	for i := 0; i < 64; i++ {
		part, err := r.NextPart()
		if err != nil {
			break
		}
		inline, ok := part.Header.(*mail.InlineHeader)
		if !ok {
			continue
		}
		ct, _, _ := inline.ContentType()
		body := io.LimitReader(part.Body, 128<<10)
		if ct == "text/plain" {
			text, err := io.ReadAll(body)
			if err == nil {
				result.Text = strings.TrimSpace(string(text))
				if result.Text != "" {
					break
				}
			}
		}
		if ct == "text/html" && fallback == "" {
			fallback = htmlText(body)
		}
	}
	if result.Text == "" {
		result.Text = fallback
	}
	result.Clipped = len(result.Text) > 40000
	result.Text = safeText(result.Text, 40000)
	return result, true
}
