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

func TestAnonymousGatewayProxiesApplicationWithoutLogin(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.Host, "127.0.0.1:") {
			t.Error("host was not rewritten to the loopback upstream")
		}
		if r.Method == http.MethodPost && r.Header.Get("Origin") != "http://"+r.Host {
			t.Error("origin was not rewritten to the loopback upstream")
		}
		if _, err := r.Cookie(cookieName); err == nil {
			t.Error("legacy access cookie leaked upstream")
		}
		switch r.URL.Path {
		case "/":
			fmt.Fprint(w, "editor")
		case "/api/session":
			if r.Header.Get("X-Jingxu-Client") != "desktop-v1" {
				t.Error("client header was lost")
			}
			http.SetCookie(w, &http.Cookie{Name: "jingxu", Value: "test-media-session", Path: "/api"})
			fmt.Fprint(w, "application session")
		case "/api/upload":
			if r.Header.Get("Authorization") != "Bearer test-app-session" || r.Header.Get("Range") != "bytes=0-3" {
				t.Error("application authorization or range header was lost")
			}
			if c, err := r.Cookie("jingxu"); err != nil || c.Value != "test-media-session" {
				t.Error("application media cookie was lost")
			}
			body, err := io.ReadAll(r.Body)
			if err != nil || string(body) != "test upload" {
				t.Error("upload body was lost")
			}
			w.WriteHeader(http.StatusNoContent)
		default:
			t.Errorf("unexpected upstream request to %s", r.URL.Path)
			http.NotFound(w, r)
		}
	}))
	defer upstream.Close()
	g, err := NewAnonymous("https://studio.example", upstream.URL)
	if err != nil {
		t.Fatal(err)
	}

	if w := request(g, http.MethodGet, "/", "", nil); w.Code != http.StatusOK || w.Body.String() != "editor" || len(w.Result().Cookies()) != 0 {
		t.Fatalf("editor response: %d %s", w.Code, w.Body.String())
	}
	if w := request(g, http.MethodGet, "/_access/login", "", nil); w.Code != http.StatusSeeOther || w.Header().Get("Location") != "/" || len(w.Result().Cookies()) != 0 {
		t.Fatalf("legacy login redirect: %d %s", w.Code, w.Header().Get("Location"))
	}
	if w := request(g, http.MethodPost, "/_access/login", "", nil); w.Code != http.StatusMethodNotAllowed || w.Header().Get("Allow") != http.MethodGet {
		t.Fatalf("legacy login form submission: %d", w.Code)
	}
	if w := request(g, http.MethodPost, "/_access/logout", "", nil); w.Code != http.StatusNotFound {
		t.Fatalf("legacy logout: %d", w.Code)
	}

	session := browserRequest(http.MethodGet, "/api/session", "")
	session.Header.Set("X-Jingxu-Client", "desktop-v1")
	w := httptest.NewRecorder()
	g.ServeHTTP(w, session)
	cookies := w.Result().Cookies()
	if w.Code != http.StatusOK || w.Body.String() != "application session" || len(cookies) != 1 || cookies[0].Name != "jingxu" {
		t.Fatalf("application session response: %d %s", w.Code, w.Body.String())
	}

	upload := browserRequest(http.MethodPost, "/api/upload", "test upload")
	upload.Header.Set("Origin", "https://studio.example")
	upload.Header.Set("Authorization", "Bearer test-app-session")
	upload.Header.Set("Range", "bytes=0-3")
	upload.AddCookie(cookies[0])
	upload.AddCookie(&http.Cookie{Name: cookieName, Value: "legacy"})
	w = httptest.NewRecorder()
	g.ServeHTTP(w, upload)
	if w.Code != http.StatusNoContent {
		t.Fatalf("upload response: %d %s", w.Code, w.Body.String())
	}
}

func TestAnonymousGatewayRejectsInvalidRequestSources(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Error("invalid request reached the application")
	}))
	defer upstream.Close()
	g, err := NewAnonymous("https://studio.example", upstream.URL)
	if err != nil {
		t.Fatal(err)
	}
	for _, change := range []func(*http.Request){
		func(r *http.Request) { r.Host = "wrong.example" },
		func(r *http.Request) { r.Header.Set("Origin", "https://wrong.example") },
		func(r *http.Request) { r.Header.Set("Sec-Fetch-Site", "cross-site") },
		func(r *http.Request) { r.URL.Scheme = "https" },
	} {
		r := browserRequest(http.MethodGet, "/api/session", "")
		change(r)
		w := httptest.NewRecorder()
		g.ServeHTTP(w, r)
		if w.Code != http.StatusForbidden {
			t.Fatalf("invalid request returned %d", w.Code)
		}
	}
}

func TestRejectsUnsafeConfiguration(t *testing.T) {
	digest := sha256.Sum256([]byte("test-only-password"))
	hash := hex.EncodeToString(digest[:])
	for _, cfg := range [][2]string{{"http://studio.example", "http://127.0.0.1:3789"}, {"https://studio.example", "http://0.0.0.0:3789"}, {"https://studio.example/path", "http://127.0.0.1:3789"}} {
		if _, err := New(cfg[0], cfg[1], "operator", hash); err == nil {
			t.Fatal("accepted unsafe configuration")
		}
		if _, err := NewAnonymous(cfg[0], cfg[1]); err == nil {
			t.Fatal("accepted unsafe configuration in anonymous mode")
		}
	}
	if _, err := New("https://studio.example", "http://127.0.0.1:3789", "", ""); err == nil {
		t.Fatal("missing credentials selected anonymous mode")
	}
}
