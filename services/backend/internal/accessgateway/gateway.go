// Package accessgateway exposes the desktop HTTP coordinator over HTTPS.
// It owns no projects, editing rules or AI credentials.
package accessgateway

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"html/template"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

const cookieName = "__Host-auto-studio-access"
const sessionLifetime = 12 * time.Hour

// Login throttling is per client address with a global flood guard. The
// counters live in memory only: restarting the service clears them, which is
// also the documented emergency way to regain access.
const (
	loginWindow     = 5 * time.Minute
	loginPerClient  = 10
	loginGlobal     = 60
	loginMaxClients = 4096
)

// credentialKind distinguishes the stored password representation.
type credentialKind int

const (
	credentialSHA256 credentialKind = iota // legacy: unsalted SHA-256 hex digest
	credentialPBKDF2                       // pbkdf2-sha256$iterations$salt$digest
)

// pbkdf2Prefix identifies a PBKDF2-HMAC-SHA256 credential in configuration.
const pbkdf2Prefix = "pbkdf2-sha256$"

// credential is a parsed password verifier. The legacy SHA-256 form is kept so
// existing deployments keep working until the operator rotates the password.
type credential struct {
	kind   credentialKind
	salt   []byte
	iter   int
	digest []byte
}

type Gateway struct {
	external   *url.URL
	anonymous  bool
	username   string
	credential credential
	totpSecret []byte
	totpGuard  *totpReplayGuard
	signingKey []byte
	proxy      *httputil.ReverseProxy
	limiter    *attemptLimiter
}

// SetTOTPSecret enables RFC 6238 6-digit TOTP 2FA on the gateway login endpoint.
func (g *Gateway) SetTOTPSecret(base32Secret string) error {
	secret, err := parseTOTPSecret(base32Secret)
	if err != nil {
		return err
	}
	g.totpSecret = secret
	g.totpGuard = &totpReplayGuard{}
	return nil
}

// New requires an HTTPS public origin and an HTTP loopback-only upstream. The
// password argument is the legacy unsalted SHA-256 hex digest; prefer
// NewWithCredential with a PBKDF2 verifier.
func New(origin, upstream, username, passwordSHA256 string) (*Gateway, error) {
	cred, err := parseCredential(passwordSHA256)
	if err != nil || cred.kind != credentialSHA256 {
		return nil, fmt.Errorf("a username and SHA-256 password digest are required")
	}
	return newPasswordGateway(origin, upstream, username, cred)
}

// NewWithCredential accepts either the legacy SHA-256 hex digest or a
// pbkdf2-sha256$<iterations>$<salt>$<digest> verifier.
func NewWithCredential(origin, upstream, username, encoded string) (*Gateway, error) {
	cred, err := parseCredential(encoded)
	if err != nil {
		return nil, fmt.Errorf("a username and password verifier are required")
	}
	return newPasswordGateway(origin, upstream, username, cred)
}

// NewAnonymous exposes the upstream without a gateway login. Anyone who can
// reach the configured HTTPS origin can use the application.
func NewAnonymous(origin, upstream string) (*Gateway, error) {
	g, err := newGateway(origin, upstream)
	if err != nil {
		return nil, err
	}
	g.anonymous = true
	g.limiter = newAttemptLimiter(loginWindow, loginPerClient, loginGlobal, loginMaxClients)
	return g, nil
}

func newPasswordGateway(origin, upstream, username string, cred credential) (*Gateway, error) {
	if strings.TrimSpace(username) == "" {
		return nil, fmt.Errorf("a username and password verifier are required")
	}
	g, err := newGateway(origin, upstream)
	if err != nil {
		return nil, err
	}
	key := make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		return nil, err
	}
	g.username = username
	g.credential = cred
	g.signingKey = key
	g.limiter = newAttemptLimiter(loginWindow, loginPerClient, loginGlobal, loginMaxClients)
	return g, nil
}

func newGateway(origin, upstream string) (*Gateway, error) {
	external, err := url.Parse(origin)
	if err != nil || external.Scheme != "https" || external.Host == "" || external.User != nil || external.Path != "" || external.RawQuery != "" || external.Fragment != "" {
		return nil, fmt.Errorf("a bare HTTPS public origin is required")
	}
	target, err := url.Parse(upstream)
	if err != nil || target.Scheme != "http" || target.Hostname() != "127.0.0.1" || target.Port() == "" || target.User != nil || target.Path != "" || target.RawQuery != "" || target.Fragment != "" {
		return nil, fmt.Errorf("an HTTP 127.0.0.1 upstream with explicit port is required")
	}
	g := &Gateway{external: external}
	g.proxy = &httputil.ReverseProxy{
		Rewrite: func(p *httputil.ProxyRequest) {
			p.SetURL(target)
			p.Out.Host = target.Host
			// Origin was checked against the public origin before rewriting.
			// Keep the desktop service's loopback Host/Origin checks unchanged.
			if p.In.Header.Get("Origin") != "" {
				p.Out.Header.Set("Origin", target.String())
			}
			p.Out.Header.Del("Cookie")
			for _, c := range p.In.Cookies() {
				if c.Name != cookieName {
					p.Out.AddCookie(c)
				}
			}
		},
		// The application sets its own CSP for media responses. Only fill in
		// the framing directive when the upstream omits one entirely, so the
		// two policies never silently intersect.
		ModifyResponse: func(resp *http.Response) error {
			if resp.Header.Get("Content-Security-Policy") == "" {
				resp.Header.Set("Content-Security-Policy", "frame-ancestors 'none'")
			}
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			http.Error(w, "编辑服务暂时不可用，请稍后刷新", http.StatusBadGateway)
		},
	}
	return g, nil
}

// parseCredential accepts both stored password formats.
func parseCredential(encoded string) (credential, error) {
	encoded = strings.TrimSpace(encoded)
	if encoded == "" {
		return credential{}, fmt.Errorf("empty password verifier")
	}
	if strings.HasPrefix(encoded, pbkdf2Prefix) {
		fields := strings.Split(encoded, "$")
		if len(fields) != 4 {
			return credential{}, fmt.Errorf("malformed pbkdf2 verifier")
		}
		iter, err := strconv.Atoi(fields[1])
		if err != nil || iter < 100000 || iter > 4000000 {
			return credential{}, fmt.Errorf("pbkdf2 iterations out of range")
		}
		salt, err := base64.RawURLEncoding.DecodeString(fields[2])
		if err != nil || len(salt) < 16 || len(salt) > 64 {
			return credential{}, fmt.Errorf("malformed pbkdf2 salt")
		}
		digest, err := base64.RawURLEncoding.DecodeString(fields[3])
		if err != nil || len(digest) < 32 || len(digest) > 64 {
			return credential{}, fmt.Errorf("malformed pbkdf2 digest")
		}
		return credential{kind: credentialPBKDF2, salt: salt, iter: iter, digest: digest}, nil
	}
	digest, err := hex.DecodeString(encoded)
	if err != nil || len(digest) != sha256.Size {
		return credential{}, fmt.Errorf("malformed password digest")
	}
	return credential{kind: credentialSHA256, digest: digest}, nil
}

// verify compares the derived digest in constant time.
func (c credential) verify(password string) bool {
	switch c.kind {
	case credentialPBKDF2:
		return hmac.Equal(pbkdf2SHA256([]byte(password), c.salt, c.iter, len(c.digest)), c.digest)
	case credentialSHA256:
		sum := sha256.Sum256([]byte(password))
		return hmac.Equal(sum[:], c.digest)
	default:
		return false
	}
}

// pbkdf2SHA256 derives keyLen bytes of PBKDF2-HMAC-SHA256 output.
func pbkdf2SHA256(password, salt []byte, iter, keyLen int) []byte {
	mac := hmac.New(sha256.New, password)
	size := mac.Size()
	blocks := (keyLen + size - 1) / size
	out := make([]byte, 0, blocks*size)
	u := make([]byte, size)
	t := make([]byte, size)
	for block := 1; block <= blocks; block++ {
		mac.Reset()
		mac.Write(salt)
		mac.Write([]byte{byte(block >> 24), byte(block >> 16), byte(block >> 8), byte(block)})
		out = mac.Sum(out)
		copy(u, out[len(out)-size:])
		copy(t, u)
		for n := 1; n < iter; n++ {
			mac.Reset()
			mac.Write(u)
			u = mac.Sum(u[:0])
			for x := range t {
				t[x] ^= u[x]
			}
		}
		copy(out[len(out)-size:], t)
	}
	return out[:keyLen]
}

// attemptLimiter is a sliding-window failure counter keyed by client address,
// with a global counter as a flood guard.
type attemptLimiter struct {
	mu      sync.Mutex
	window  time.Duration
	perKey  int
	global  int
	maxKeys int
	now     func() time.Time
	byKey   map[string][]time.Time
	all     []time.Time
}

func newAttemptLimiter(window time.Duration, perKey, global, maxKeys int) *attemptLimiter {
	return &attemptLimiter{
		window:  window,
		perKey:  perKey,
		global:  global,
		maxKeys: maxKeys,
		now:     time.Now,
		byKey:   make(map[string][]time.Time),
	}
}

func (l *attemptLimiter) pruneLocked(now time.Time) {
	cutoff := now.Add(-l.window)
	kept := l.all[:0]
	for _, at := range l.all {
		if at.After(cutoff) {
			kept = append(kept, at)
		}
	}
	l.all = kept
	for key, stamps := range l.byKey {
		alive := stamps[:0]
		for _, at := range stamps {
			if at.After(cutoff) {
				alive = append(alive, at)
			}
		}
		if len(alive) == 0 {
			delete(l.byKey, key)
			continue
		}
		l.byKey[key] = alive
	}
}

func (l *attemptLimiter) wait(now, oldest time.Time) time.Duration {
	d := oldest.Add(l.window).Sub(now)
	if d < time.Second {
		return time.Second
	}
	return d
}

// blocked reports whether an attempt from key may proceed, and how long the
// caller should wait when it may not.
func (l *attemptLimiter) blocked(key string) (bool, time.Duration) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	l.pruneLocked(now)
	if _, known := l.byKey[key]; !known && len(l.byKey) >= l.maxKeys {
		// Fail closed rather than grow without bound under address rotation.
		return true, l.window
	}
	if len(l.all) >= l.global {
		return true, l.wait(now, l.all[0])
	}
	if stamps := l.byKey[key]; len(stamps) >= l.perKey {
		return true, l.wait(now, stamps[0])
	}
	return false, 0
}

func (l *attemptLimiter) fail(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	l.all = append(l.all, now)
	l.byKey[key] = append(l.byKey[key], now)
}

func (l *attemptLimiter) clear(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.byKey, key)
}

// clientAddress returns the peer address only. Forwarded headers are not
// trusted because the gateway terminates TLS itself; add explicit proxy
// handling before placing a load balancer in front of it.
func clientAddress(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func (g *Gateway) signature(payload string) string {
	m := hmac.New(sha256.New, g.signingKey)
	m.Write([]byte(payload))
	return base64.RawURLEncoding.EncodeToString(m.Sum(nil))
}

func (g *Gateway) authenticated(r *http.Request) bool {
	cookie, err := r.Cookie(cookieName)
	if err != nil {
		return false
	}
	parts := strings.Split(cookie.Value, ".")
	if len(parts) != 3 || !hmac.Equal([]byte(g.signature(parts[0]+"."+parts[1])), []byte(parts[2])) {
		return false
	}
	expires, err := strconv.ParseInt(parts[0], 10, 64)
	return err == nil && time.Now().Unix() < expires
}

func (g *Gateway) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Referrer-Policy", "same-origin")
	w.Header().Set("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
	// Clickjacking protection for proxied responses; a CSP frame-ancestors
	// directive is added only when the upstream does not send one.
	w.Header().Set("X-Frame-Options", "DENY")
	if r.Host != g.external.Host || r.URL.IsAbs() || r.Header.Get("Sec-Fetch-Site") == "cross-site" || (r.Header.Get("Origin") != "" && r.Header.Get("Origin") != g.external.String()) {
		http.Error(w, "请求来源无效", http.StatusForbidden)
		return
	}
	if g.anonymous {
		switch r.URL.Path {
		case "/_access/login":
			if r.Method == http.MethodGet {
				http.Redirect(w, r, "/", http.StatusSeeOther)
			} else {
				w.Header().Set("Allow", http.MethodGet)
				http.Error(w, "请求方式不支持", http.StatusMethodNotAllowed)
			}
		case "/_access/logout":
			http.NotFound(w, r)
		default:
			g.proxy.ServeHTTP(w, r)
		}
		return
	}
	if r.URL.Path == "/_access/login" {
		if r.Method == http.MethodGet {
			g.loginPage(w, "")
			return
		}
		if r.Method != http.MethodPost {
			w.Header().Set("Allow", "GET, POST")
			http.Error(w, "请求方式不支持", 405)
			return
		}
		client := clientAddress(r)
		if limited, wait := g.limiter.blocked(client); limited {
			seconds := int(wait / time.Second)
			if seconds < 1 {
				seconds = 1
			}
			w.Header().Set("Retry-After", strconv.Itoa(seconds))
			log.Printf("access_gateway event=login_throttled client=%s retry_after=%ds", client, seconds)
			http.Error(w, "登录尝试过多，请稍后重试", http.StatusTooManyRequests)
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 8192)
		if err := r.ParseForm(); err != nil {
			http.Error(w, "登录信息无效", 400)
			return
		}
		userOK := hmac.Equal([]byte(r.PostForm.Get("username")), []byte(g.username))
		passOK := g.credential.verify(r.PostForm.Get("password"))
		totpOK := true
		if len(g.totpSecret) > 0 {
			totpOK = g.totpGuard != nil && g.totpGuard.verifyAndConsume(g.totpSecret, r.PostForm.Get("totp"), time.Now())
		}
		if !userOK || !passOK || !totpOK {
			g.limiter.fail(client)
			log.Printf("access_gateway event=login_failed client=%s", client)
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.WriteHeader(http.StatusUnauthorized)
			g.loginPage(w, "账号、密码或动态验证码不正确")
			return
		}
		g.limiter.clear(client)
		log.Printf("access_gateway event=login_ok client=%s", client)
		nonce := make([]byte, 24)
		if _, err := rand.Read(nonce); err != nil {
			http.Error(w, "无法建立会话", 500)
			return
		}
		payload := strconv.FormatInt(time.Now().Add(sessionLifetime).Unix(), 10) + "." + base64.RawURLEncoding.EncodeToString(nonce)
		http.SetCookie(w, &http.Cookie{Name: cookieName, Value: payload + "." + g.signature(payload), Path: "/", Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: int(sessionLifetime.Seconds())})
		http.Redirect(w, r, "/", http.StatusSeeOther)
		return
	}
	if !g.authenticated(r) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(401)
			fmt.Fprint(w, `{"error":"登录已失效，请刷新页面重新登录"}`)
			return
		}
		http.Redirect(w, r, "/_access/login", http.StatusSeeOther)
		return
	}
	if r.URL.Path == "/_access/logout" {
		if r.Method != http.MethodPost {
			w.Header().Set("Allow", "POST")
			http.Error(w, "请求方式不支持", 405)
			return
		}
		http.SetCookie(w, &http.Cookie{Name: cookieName, Value: "", Path: "/", Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: -1})
		http.Redirect(w, r, "/_access/login", http.StatusSeeOther)
		return
	}
	g.proxy.ServeHTTP(w, r)
}

var loginTemplate = template.Must(template.New("login").Parse(`<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>登录 · ClipForge</title>
<style>body{margin:0;background:#101115;color:#eee;font:15px system-ui,sans-serif;display:grid;min-height:100svh;place-items:center}main{width:min(360px,calc(100vw - 72px));padding:32px;background:#191b21;border:1px solid #30333b;border-radius:18px}h1{font-size:25px;margin:0 0 10px}p{line-height:1.7;color:#acb0bd}label{display:block;margin-top:22px}input,button{box-sizing:border-box;width:100%;padding:13px;margin-top:9px;border-radius:8px;font:inherit}input{background:#101115;border:1px solid #505461;color:#fff}button{margin-top:28px;background:#baff67;border:0;color:#142006;font-weight:650;cursor:pointer}input:focus-visible,button:focus-visible{outline:2px solid #baff67;outline-offset:3px}.error{color:#ffb5a5}</style></head>
<body><main><h1>ClipForge</h1><p>登录视频剪辑工作台，继续你的创作。</p><form method="post" action="/_access/login"><label for="username">账号</label><input id="username" name="username" autocomplete="username" required maxlength="100"><label for="password">密码</label><input id="password" name="password" type="password" autocomplete="current-password" required maxlength="512">{{if .RequireTOTP}}<label for="totp">动态验证码（6 位 TOTP）</label><input id="totp" name="totp" inputmode="numeric" pattern="[0-9]{6}" autocomplete="one-time-code" required maxlength="6">{{end}}{{if .Message}}<p class="error" role="alert">{{.Message}}</p>{{end}}<button type="submit">进入工作台</button></form></main></body></html>`))

func (g *Gateway) loginPage(w http.ResponseWriter, message string) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
	_ = loginTemplate.Execute(w, struct {
		Message     string
		RequireTOTP bool
	}{
		Message:     message,
		RequireTOTP: len(g.totpSecret) > 0,
	})
}
