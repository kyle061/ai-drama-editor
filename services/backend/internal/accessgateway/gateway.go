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

type Gateway struct {
	external     *url.URL
	anonymous    bool
	username     string
	passwordHash []byte
	signingKey   []byte
	proxy        *httputil.ReverseProxy
	mu           sync.Mutex
	window       time.Time
	attempts     int
}

// New requires an HTTPS public origin and an HTTP loopback-only upstream.
func New(origin, upstream, username, passwordSHA256 string) (*Gateway, error) {
	g, err := newGateway(origin, upstream)
	if err != nil {
		return nil, err
	}
	digest, err := hex.DecodeString(passwordSHA256)
	if err != nil || len(digest) != sha256.Size || strings.TrimSpace(username) == "" {
		return nil, fmt.Errorf("a username and SHA-256 password digest are required")
	}
	key := make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		return nil, err
	}
	g.username = username
	g.passwordHash = digest
	g.signingKey = key
	return g, nil
}

// NewAnonymous exposes the upstream without a gateway login. Anyone who can
// reach the configured HTTPS origin can use the application.
func NewAnonymous(origin, upstream string) (*Gateway, error) {
	g, err := newGateway(origin, upstream)
	if err != nil {
		return nil, err
	}
	g.anonymous = true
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
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			http.Error(w, "编辑服务暂时不可用，请稍后刷新", http.StatusBadGateway)
		},
	}
	return g, nil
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

func (g *Gateway) allowLogin() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	if time.Since(g.window) >= time.Minute {
		g.window = time.Now()
		g.attempts = 0
	}
	g.attempts++
	return g.attempts <= 20
}

func (g *Gateway) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Referrer-Policy", "same-origin")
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
		if !g.allowLogin() {
			w.Header().Set("Retry-After", "60")
			http.Error(w, "登录尝试过多，请一分钟后重试", 429)
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 8192)
		if err := r.ParseForm(); err != nil {
			http.Error(w, "登录信息无效", 400)
			return
		}
		digest := sha256.Sum256([]byte(r.PostForm.Get("password")))
		if !hmac.Equal(digest[:], g.passwordHash) || !hmac.Equal([]byte(r.PostForm.Get("username")), []byte(g.username)) {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.WriteHeader(http.StatusUnauthorized)
			g.loginPage(w, "账号或密码不正确")
			return
		}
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
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>登录 · AI Auto Studio</title>
<style>body{margin:0;background:#101115;color:#eee;font:15px system-ui,sans-serif;display:grid;min-height:100svh;place-items:center}main{width:min(360px,calc(100vw - 72px));padding:32px;background:#191b21;border:1px solid #30333b;border-radius:18px}h1{font-size:25px;margin:0 0 10px}p{line-height:1.7;color:#acb0bd}label{display:block;margin-top:22px}input,button{box-sizing:border-box;width:100%;padding:13px;margin-top:9px;border-radius:8px;font:inherit}input{background:#101115;border:1px solid #505461;color:#fff}button{margin-top:28px;background:#baff67;border:0;color:#142006;font-weight:650;cursor:pointer}input:focus-visible,button:focus-visible{outline:2px solid #baff67;outline-offset:3px}.error{color:#ffb5a5}</style></head>
<body><main><h1>AI Auto Studio</h1><p>登录视频剪辑工作台，继续你的创作。</p><form method="post" action="/_access/login"><label for="username">账号</label><input id="username" name="username" autocomplete="username" required maxlength="100"><label for="password">密码</label><input id="password" name="password" type="password" autocomplete="current-password" required maxlength="512">{{if .}}<p class="error" role="alert">{{.}}</p>{{end}}<button type="submit">进入工作台</button></form></main></body></html>`))

func (g *Gateway) loginPage(w http.ResponseWriter, message string) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
	_ = loginTemplate.Execute(w, message)
}
