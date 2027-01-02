package dot

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"html/template"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"golang.org/x/time/rate"
)

// A personal, in-memory OAuth authorization server for one running Aleph
// session. Registration is public. Authorization requires a one-use secret
// displayed only in the native window. Nothing survives Disconnect or exit.
const scope = "aleph.shared"

type client struct {
	ID        string   `json:"client_id"`
	Redirects []string `json:"redirect_uris"`
	Method    string   `json:"token_endpoint_auth_method"`
}
type approval struct {
	client, redirect, challenge, resource string
	until                                 time.Time
}
type credentials struct {
	client, access, refresh, resource string
	expires, until                    time.Time
}

type access struct {
	mu           sync.Mutex
	origin       string
	clients      map[string]client
	grants       map[string]approval
	credentials  credentials
	pin          string
	until        time.Time
	attempts     *rate.Limiter
	calls        *rate.Limiter
	registerRate *rate.Limiter
}

var redirectURI = regexp.MustCompile(`^https://chatgpt\.com/(connector_platform_oauth_redirect|connector/oauth/[a-zA-Z0-9_-]{1,160})$`)
var challenge = regexp.MustCompile(`^[a-zA-Z0-9_-]{43}$`)
var verifier = regexp.MustCompile(`^[a-zA-Z0-9._~-]{43,128}$`)

func random(n int) string {
	data := make([]byte, n)
	rand.Read(data)
	return base64.RawURLEncoding.EncodeToString(data)
}
func same(a, b string) bool {
	return a != "" && b != "" && subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}
func newAccess(origin string) *access {
	return &access{origin: origin, clients: make(map[string]client), grants: make(map[string]approval),
		pin: random(15), until: time.Now().Add(10 * time.Minute), attempts: rate.NewLimiter(rate.Limit(1), 10),
		calls: rate.NewLimiter(rate.Limit(6), 30), registerRate: rate.NewLimiter(rate.Every(time.Minute), 10)}
}
func (a *access) pairing(renew bool) (string, bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if renew {
		a.credentials = credentials{}
		clear(a.grants)
		a.pin = random(15)
		a.until = time.Now().Add(10 * time.Minute)
	}
	if time.Now().After(a.until) {
		a.pin = ""
	}
	return a.pin, a.credentials.access != "" && time.Now().Before(a.credentials.until)
}
func respond(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func (a *access) resourceOK(s string) bool {
	return s == a.origin || s == a.origin+"/" || s == a.origin+"/mcp"
}
func (a *access) authorized(r *http.Request) bool {
	h := r.Header.Get("Authorization")
	if !strings.HasPrefix(h, "Bearer ") {
		return false
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	return time.Now().Before(a.credentials.expires) && a.resourceOK(a.credentials.resource) && same(a.credentials.access, h[7:])
}
func (a *access) handler(tools http.Handler) http.Handler {
	mux := http.NewServeMux()
	metadata := func(w http.ResponseWriter, r *http.Request) {
		respond(w, 200, map[string]any{"resource": a.origin + "/mcp", "authorization_servers": []string{a.origin},
			"scopes_supported": []string{scope}, "bearer_methods_supported": []string{"header"}})
	}
	mux.HandleFunc("GET /.well-known/oauth-protected-resource/mcp", metadata)
	mux.HandleFunc("GET /.well-known/oauth-protected-resource", metadata)
	mux.HandleFunc("GET /.well-known/oauth-authorization-server", func(w http.ResponseWriter, r *http.Request) {
		respond(w, 200, map[string]any{"issuer": a.origin, "authorization_endpoint": a.origin + "/authorize", "token_endpoint": a.origin + "/token",
			"registration_endpoint": a.origin + "/register", "response_types_supported": []string{"code"},
			"grant_types_supported": []string{"authorization_code", "refresh_token"}, "token_endpoint_auth_methods_supported": []string{"none"},
			"code_challenge_methods_supported": []string{"S256"}, "authorization_response_iss_parameter_supported": true, "scopes_supported": []string{scope}})
	})
	mux.HandleFunc("POST /register", a.register)
	mux.HandleFunc("GET /authorize", a.authorize)
	mux.HandleFunc("POST /authorize", a.authorize)
	mux.HandleFunc("POST /token", a.token)
	mux.HandleFunc("/mcp", func(w http.ResponseWriter, r *http.Request) {
		if !a.authorized(r) {
			w.Header().Set("WWW-Authenticate", `Bearer resource_metadata="`+a.origin+`/.well-known/oauth-protected-resource/mcp", scope="`+scope+`"`)
			respond(w, 401, map[string]string{"error": "unauthorized"})
			return
		}
		if !a.calls.Allow() {
			http.Error(w, "Busy", 429)
			return
		}
		tools.ServeHTTP(w, r)
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
		if !strings.EqualFold(r.Host, strings.TrimPrefix(a.origin, "https://")) || len(r.URL.RawQuery) > 8192 {
			http.Error(w, "Invalid origin", 400)
			return
		}
		if o := r.Header.Get("Origin"); o != "" && o != a.origin && o != "https://chatgpt.com" {
			http.Error(w, "Invalid origin", 403)
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
		mux.ServeHTTP(w, r)
	})
}
func (a *access) register(w http.ResponseWriter, r *http.Request) {
	if !a.registerRate.Allow() {
		http.Error(w, "Busy", 429)
		return
	}
	var v client
	if json.NewDecoder(r.Body).Decode(&v) != nil || len(v.Redirects) == 0 || len(v.Redirects) > 5 || v.Method != "" && v.Method != "none" {
		respond(w, 400, map[string]string{"error": "invalid_client_metadata"})
		return
	}
	for _, u := range v.Redirects {
		if !redirectURI.MatchString(u) {
			respond(w, 400, map[string]string{"error": "invalid_redirect_uri"})
			return
		}
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	v.ID = random(24)
	v.Method = "none"
	if len(a.clients) > 128 {
		clear(a.clients)
	}
	a.clients[v.ID] = v
	respond(w, 201, v)
}

var grantPage = template.Must(template.New("connect").Parse(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Aleph · ChatGPT</title>
<style>body{background:#f7f4f1;color:#28231f;font:16px/1.5 system-ui;margin:0}main{max-width:24rem;margin:10vh auto;padding:2rem}h1{font-size:1.75rem;line-height:1.1;letter-spacing:-.04em}p{color:#584e47}input,button{display:block;width:100%;margin-top:12px;padding:12px;border:1px solid #d5ccc8;border-radius:10px;font:inherit;box-sizing:border-box}button{background:#983f20;color:white;border:0;cursor:pointer}</style>
<main><b>Aleph · ChatGPT</b><h1>Connect to this computer</h1><p>ChatGPT and your dot can read items you explicitly share with this link and leave requests for your review. Disconnect in Aleph to stop access.</p><form method="post" action="/authorize">
{{range $key,$value:=.}}<input type="hidden" name="{{$key}}" value="{{$value}}">{{end}}
<label>One-time code shown in Aleph<input type="password" required autocomplete="off" name="pin" maxlength="32"></label><button>Connect ChatGPT</button></form></main></html>`))

func (a *access) authorize(w http.ResponseWriter, r *http.Request) {
	if r.ParseForm() != nil {
		http.Error(w, "Invalid request", 400)
		return
	}
	args := r.URL.Query()
	if r.Method == "POST" {
		if r.Header.Get("Origin") != a.origin || !a.attempts.Allow() {
			http.Error(w, "Request refused", 403)
			return
		}
		args = r.PostForm
	}
	redirect := args.Get("redirect_uri")
	id := args.Get("client_id")
	value := args.Get("code_challenge")
	resource := args.Get("resource")
	state := args.Get("state")
	a.mu.Lock()
	defer a.mu.Unlock()
	c, ok := a.clients[id]
	if !ok || !slices.Contains(c.Redirects, redirect) || args.Get("response_type") != "code" || args.Get("code_challenge_method") != "S256" ||
		!challenge.MatchString(value) || !a.resourceOK(resource) || state == "" || len(state) > 2048 || args.Get("scope") != "" && args.Get("scope") != scope {
		http.Error(w, "Unsupported authorization request", 400)
		return
	}
	if r.Method == "GET" {
		// Form navigations need a same-origin Origin header. no-referrer
		// serializes it as null in Chromium, which the POST must reject.
		w.Header().Set("Referrer-Policy", "same-origin")
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		form := map[string]string{}
		for _, key := range []string{"client_id", "code_challenge", "code_challenge_method", "state", "redirect_uri", "resource", "scope", "response_type"} {
			form[key] = args.Get(key)
		}
		_ = grantPage.Execute(w, form)
		return
	}
	if time.Now().After(a.until) || !same(a.pin, strings.TrimSpace(args.Get("pin"))) {
		http.Error(w, "Check the code in Aleph and try again.", 403)
		return
	}
	a.pin = ""
	key := random(32)
	a.grants[key] = approval{id, redirect, value, resource, time.Now().Add(90 * time.Second)}
	param := url.Values{"code": {key}, "state": {state}, "iss": {a.origin}}
	w.Header().Set("Location", redirect+"?"+param.Encode())
	w.WriteHeader(http.StatusSeeOther)
}
func (a *access) token(w http.ResponseWriter, r *http.Request) {
	if r.ParseForm() != nil {
		http.Error(w, "Invalid token request", 400)
		return
	}
	v := r.PostForm
	clientID := v.Get("client_id")
	resource := v.Get("resource")
	a.mu.Lock()
	defer a.mu.Unlock()
	invalid := func() { respond(w, 400, map[string]string{"error": "invalid_grant"}) }
	if !a.resourceOK(resource) || clientID == "" || v.Get("scope") != "" && v.Get("scope") != scope {
		invalid()
		return
	}
	now := time.Now()
	until := now.Add(24 * time.Hour)
	switch v.Get("grant_type") {
	case "authorization_code":
		code := v.Get("code")
		g, ok := a.grants[code]
		delete(a.grants, code)
		pin := v.Get("code_verifier")
		digest := sha256.Sum256([]byte(pin))
		if !ok || now.After(g.until) || g.resource != resource || g.client != clientID || v.Get("redirect_uri") != g.redirect || !verifier.MatchString(pin) || !same(g.challenge, base64.RawURLEncoding.EncodeToString(digest[:])) {
			invalid()
			return
		}
	case "refresh_token":
		prior := a.credentials
		if !same(prior.refresh, v.Get("refresh_token")) || clientID != prior.client || resource != prior.resource || now.After(prior.until) {
			invalid()
			return
		}
		until = prior.until
	default:
		invalid()
		return
	}
	expires := now.Add(time.Hour)
	if until.Before(expires) {
		expires = until
	}
	a.credentials = credentials{clientID, random(32), random(32), resource, expires, until}
	respond(w, 200, map[string]any{"access_token": a.credentials.access, "token_type": "Bearer", "expires_in": int(expires.Sub(now).Seconds()), "refresh_token": a.credentials.refresh, "scope": scope})
}
