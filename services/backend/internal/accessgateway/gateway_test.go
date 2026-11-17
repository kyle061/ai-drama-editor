package accessgateway

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func newTestGateway(t *testing.T, handler http.Handler) *Gateway {
	t.Helper()
	upstream := httptest.NewServer(handler)
	t.Cleanup(upstream.Close)
	digest := sha256.Sum256([]byte("test-only-password"))
	g, err := New("https://studio.example", upstream.URL, "operator", hex.EncodeToString(digest[:]))
	if err != nil {
		t.Fatal(err)
	}
	return g
}

func browserRequest(method, path, body string) *http.Request {
	r := httptest.NewRequest(method, "https://studio.example"+path, strings.NewReader(body))
	// A browser sends origin-form request targets to an HTTPS origin server.
	r.URL.Scheme = ""
	r.URL.Host = ""
	return r
}

func request(g *Gateway, method, path, body string, cookie *http.Cookie) *httptest.ResponseRecorder {
	r := browserRequest(method, path, body)
	if method == "POST" {
		r.Header.Set("Origin", "https://studio.example")
		r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	}
	if cookie != nil {
		r.AddCookie(cookie)
	}
	w := httptest.NewRecorder()
	g.ServeHTTP(w, r)
	return w
}

func login(t *testing.T, g *Gateway) *http.Cookie {
	t.Helper()
	w := request(g, "POST", "/_access/login", url.Values{"username": {"operator"}, "password": {"test-only-password"}}.Encode(), nil)
	if w.Code != 303 {
		t.Fatalf("login: %d %s", w.Code, w.Body.String())
	}
	c := w.Result().Cookies()[0]
	if !c.Secure || !c.HttpOnly || c.SameSite != http.SameSiteStrictMode || c.Path != "/" {
		t.Fatal("unsafe session cookie")
	}
	return c
}

func TestProtectsAllUpstreamEndpoints(t *testing.T) {
	g := newTestGateway(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { t.Error("unauthenticated request reached app") }))
	for _, path := range []string{"/api/session", "/api/projects/x/media", "/api/projects/x/download"} {
		if w := request(g, "GET", path, "", nil); w.Code != 401 {
			t.Fatalf("%s: %d", path, w.Code)
		}
	}
	if w := request(g, "GET", "/", "", nil); w.Code != 303 || w.Header().Get("Location") != "/_access/login" {
		t.Fatal("missing login redirect")
	}
	if w := request(g, "POST", "/_access/login", "username=operator&password=wrong", nil); w.Code != 401 {
		t.Fatal("accepted invalid password")
	}
}

func TestPreservesBearerCookiesRangeAndBody(t *testing.T) {
	g := newTestGateway(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.Host, "127.0.0.1:") || r.Header.Get("Origin") != "http://"+r.Host {
			t.Error("invalid loopback request")
		}
		if r.Header.Get("Authorization") != "Bearer app-session" || r.Header.Get("Range") != "bytes=0-3" {
			t.Error("lost bearer or range")
		}
		if _, err := r.Cookie(cookieName); err == nil {
			t.Error("access cookie leaked upstream")
		}
		if c, err := r.Cookie("jingxu"); err != nil || c.Value != "media-session" {
			t.Error("lost media cookie")
		}
		body, _ := io.ReadAll(r.Body)
		if string(body) != "actual-upload" {
			t.Error("lost upload")
		}
		w.Header().Set("Content-Range", "bytes 0-3/4")
		w.Header().Set("Content-Security-Policy", "media-src blob:")
		w.WriteHeader(206)
		fmt.Fprint(w, "data")
	}))
	c := login(t, g)
	r := browserRequest("POST", "/api/upload", "actual-upload")
	r.AddCookie(c)
	r.AddCookie(&http.Cookie{Name: "jingxu", Value: "media-session"})
	r.Header.Set("Origin", "https://studio.example")
	r.Header.Set("Authorization", "Bearer app-session")
	r.Header.Set("Range", "bytes=0-3")
	w := httptest.NewRecorder()
	g.ServeHTTP(w, r)
	if w.Code != 206 || w.Body.String() != "data" || w.Header().Get("Content-Range") == "" || w.Header().Get("Content-Security-Policy") != "media-src blob:" {
		t.Fatal("proxy response changed")
	}
}

func TestRejectsCrossSiteHostAndTamperedSession(t *testing.T) {
	g := newTestGateway(t, http.NotFoundHandler())
	c := login(t, g)
	for _, change := range []func(*http.Request){
		func(r *http.Request) { r.Host = "evil.example" },
		func(r *http.Request) { r.Header.Set("Origin", "https://evil.example") },
		func(r *http.Request) { r.Header.Set("Sec-Fetch-Site", "cross-site") },
	} {
		r := browserRequest("POST", "/api/bootstrap", "")
		r.AddCookie(c)
		change(r)
		w := httptest.NewRecorder()
		g.ServeHTTP(w, r)
		if w.Code != 403 {
			t.Fatal("accepted foreign request")
		}
	}
	c.Value += "tampered"
	if w := request(g, "GET", "/api/session", "", c); w.Code != 401 {
		t.Fatal("accepted forged session")
	}
	expired := "1.nonce"
	c.Value = expired + "." + g.signature(expired)
	if w := request(g, "GET", "/api/session", "", c); w.Code != 401 {
		t.Fatal("accepted expired session")
	}
}

func TestLimitsLoginAndLogoutClearsCookie(t *testing.T) {
	g := newTestGateway(t, http.NotFoundHandler())
	c := login(t, g)
	w := request(g, "POST", "/_access/logout", "", c)
	if w.Code != 303 || w.Result().Cookies()[0].MaxAge != -1 {
		t.Fatal("logout did not clear cookie")
	}
	for i := 0; i < 20; i++ {
		request(g, "POST", "/_access/login", "", nil)
	}
	if w := request(g, "POST", "/_access/login", "", nil); w.Code != 429 {
		t.Fatal("missing login rate limit")
	}
}

func TestRejectsUnsafeConfiguration(t *testing.T) {
	digest := sha256.Sum256([]byte("test-only-password"))
	hash := hex.EncodeToString(digest[:])
	for _, cfg := range [][2]string{{"http://studio.example", "http://127.0.0.1:3789"}, {"https://studio.example", "http://0.0.0.0:3789"}, {"https://studio.example/path", "http://127.0.0.1:3789"}} {
		if _, err := New(cfg[0], cfg[1], "operator", hash); err == nil {
			t.Fatal("accepted unsafe configuration")
		}
	}
}
