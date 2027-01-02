package dot

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

// Exercise the actual Streamable HTTP SDK handler. No OAuth, Gmail or Tailscale
// account, Internet listener, model or external recipient is involved.
func TestOneSession(t *testing.T) {
	const base = "https://aleph.example.test"
	const callback = "https://chatgpt.com/connector_platform_oauth_redirect"
	a := newAccess(base)
	var s shelf
	if !s.add("task", "Budget", "shared data") || s.add("unknown", "Other", "unexpected") {
		t.Fatal("snapshot")
	}
	endpoint := a.handler(s.tools())
	bearer := ""
	request := func(method, path, data string, status int) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, base+path, strings.NewReader(data))
		if path == "/register" || path == "/mcp" {
			req.Header.Set("Content-Type", "application/json")
		} else if method == "POST" {
			req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		}
		if path == "/authorize" {
			req.Header.Set("Origin", base)
		}
		if path == "/mcp" {
			req.Header.Set("Accept", "application/json, text/event-stream")
			req.Header.Set("MCP-Protocol-Version", "2025-06-18")
			if bearer != "" {
				req.Header.Set("Authorization", "Bearer "+bearer)
			}
		}
		w := httptest.NewRecorder()
		endpoint.ServeHTTP(w, req)
		if w.Code != status {
			t.Fatalf("%s %s: %d want %d: %.300s", method, path, w.Code, status, w.Body.String())
		}
		return w
	}
	unauthorized := request("POST", "/mcp", "{}", 401)
	if !strings.Contains(unauthorized.Header().Get("WWW-Authenticate"), base+"/.well-known/oauth-protected-resource/mcp") {
		t.Fatal("missing discovery")
	}
	request("GET", "/.well-known/oauth-protected-resource/mcp", "", 200)
	request("GET", "/.well-known/oauth-authorization-server", "", 200)
	request("POST", "/register", `{"redirect_uris":["https://elsewhere.invalid/callback"]}`, 400)
	var client client
	err := json.Unmarshal(request("POST", "/register", `{"redirect_uris":["`+callback+`"],"token_endpoint_auth_method":"none"}`, 201).Body.Bytes(), &client)
	if err != nil || client.ID == "" {
		t.Fatal("registration")
	}
	verifier := random(40)
	digest := sha256.Sum256([]byte(verifier))
	params := url.Values{"client_id": {client.ID}, "state": {"a&b"}, "response_type": {"code"}, "resource": {base + "/mcp"}, "scope": {scope}, "redirect_uri": {callback}, "code_challenge_method": {"S256"}, "code_challenge": {base64.RawURLEncoding.EncodeToString(digest[:])}}
	secret, _ := a.pairing(false)
	page := request("GET", "/authorize?"+params.Encode(), "", 200)
	if page.Header().Get("Referrer-Policy") != "same-origin" {
		t.Fatal("form origin stripped")
	}
	if secret == "" || strings.Contains(page.Body.String(), secret) {
		t.Fatal("unexpected code disclosure")
	}
	params.Set("pin", "incorrect")
	request("POST", "/authorize", params.Encode(), 403)
	params.Set("pin", secret)
	approved := request("POST", "/authorize", params.Encode(), 303)
	request("POST", "/authorize", params.Encode(), 403)
	to, err := url.Parse(approved.Header().Get("Location"))
	if err != nil || to.Query().Get("state") != "a&b" || to.Query().Get("code") == "" {
		t.Fatal("callback")
	}
	code := url.Values{"client_id": {client.ID}, "grant_type": {"authorization_code"}, "resource": {base + "/mcp"}, "redirect_uri": {callback}, "code_verifier": {verifier}, "code": {to.Query().Get("code")}}
	readToken := func(params url.Values) string {
		t.Helper()
		var v map[string]any
		if err := json.Unmarshal(request("POST", "/token", params.Encode(), 200).Body.Bytes(), &v); err != nil {
			t.Fatal(err)
		}
		bearer = v["access_token"].(string)
		return v["refresh_token"].(string)
	}
	refresh := readToken(code)
	request("POST", "/token", code.Encode(), 400)
	tools := request("POST", "/mcp", `{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}`, 200)
	var known struct {
		Result struct{ Tools []struct{ Name string } }
	}
	if err := json.Unmarshal(tools.Body.Bytes(), &known); err != nil || len(known.Result.Tools) != 3 {
		t.Fatalf("tool inventory: %.220s", tools.Body.String())
	}
	call := func(name, arg string) string {
		t.Helper()
		return request("POST", "/mcp", fmt.Sprintf(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":%q,"arguments":%s}}`, name, arg), 200).Body.String()
	}
	items, _ := s.list()
	listed := call("list_shared_items", "{}")
	if !strings.Contains(listed, items[0].ID) || strings.Contains(listed, "shared data") {
		t.Fatalf("list: %.240s", listed)
	}
	item := fmt.Sprintf(`{"id":%q}`, items[0].ID)
	if read := call("read_shared_item", item); !strings.Contains(read, "shared data") {
		t.Fatalf("read: %.220s", read)
	}
	for range 2 {
		call("leave_request", `{"title":"For review","text":"Needs approval"}`)
	}
	_, inbox := s.list()
	if len(inbox) != 1 {
		t.Fatal("duplicate request")
	}
	if strings.Contains(call("list_shared_items", "{}"), inbox[0].ID) {
		t.Fatal("inbox must be private")
	}
	s.remove(items[0].ID)
	if strings.Contains(call("read_shared_item", item), "shared data") {
		t.Fatal("revoked item")
	}
	params = url.Values{"grant_type": {"refresh_token"}, "resource": {base + "/mcp"}, "refresh_token": {refresh}, "client_id": {client.ID}}
	old := bearer
	next := readToken(params)
	if bearer == old || next == refresh {
		t.Fatal("tokens not rotated")
	}
	request("POST", "/token", params.Encode(), 400)
	offline := link{auth: a}
	offline.failed.Store(true)
	offline.command(linkInput{Op: "rotate"})
	if pin, paired := a.pairing(false); paired || pin == "" || pin == secret {
		t.Fatal("offline rotation did not revoke the old grant")
	}
	request("POST", "/mcp", "{}", 401)
	params.Set("refresh_token", next)
	request("POST", "/token", params.Encode(), 400)
}

func TestMailEnvelope(t *testing.T) {
	e := envelope{Op: "send", Address: "example@gmail.com", Dot: "example@dotmail.com", Secret: strings.Repeat("x", 16), Subject: "Новый план", Body: "Привет!\nДетали.", ID: "aleph-" + strings.Repeat("a", 32) + "@gmail.com", Root: "task@example.test", ReplyTo: "reply@example.test"}
	if !e.valid() {
		t.Fatal("invalid fixture")
	}
	for _, v := range []string{"someone@thirdparty.example", "example@dotmail.com\r\nX:", "x@dotmail.com.example"} {
		bad := e
		bad.Dot = v
		if bad.valid() {
			t.Fatal("unexpected recipient")
		}
	}
	bad := e
	bad.Subject += "\nBcc: other@example.test"
	if bad.valid() {
		t.Fatal("multiline subject")
	}
	raw := e.wire(time.Now())
	if strings.Contains(string(raw), e.Secret) {
		t.Fatal("app password in mail")
	}
	got, ok := parseMail(raw, e.Address, 42)
	if !ok || got.Subject != e.Subject || got.Text != e.Body || got.Verified || len(got.Refs) < 1 || got.Refs[0] != e.ReplyTo {
		t.Fatalf("message: %+v", got)
	}
	if _, ok := parseMail(raw, e.Dot, 42); ok {
		t.Fatal("wrong sender")
	}
	auth := "Authentication-Results: mx.google.com;\r\n dmarc=pass (p=REJECT) header.from=dotmail.com\r\n"
	msg := "From: Dot <example@dotmail.com>\r\nMessage-ID: <test@example.test>\r\nSubject: Review\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<div>Result</div><script>hidden</script><blockquote>quote</blockquote>"
	got, ok = parseMail([]byte(auth+msg), e.Dot, 42)
	if !ok || !got.Verified || got.Text != "Result" {
		t.Fatalf("mail: %+v", got)
	}
	got, ok = parseMail([]byte(strings.ReplaceAll(auth, "dmarc=pass", "dmarc=fail")+msg), e.Dot, 42)
	if !ok || got.Verified {
		t.Fatal("unverified mail")
	}
}
