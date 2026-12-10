package accessgateway

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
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

// loginAttemptCode runs a login POST from a specific client address so the
// per-client throttling can be exercised.
func loginAttemptCode(g *Gateway, client, user, pass string) int {
	r := browserRequest("POST", "/_access/login", url.Values{"username": {user}, "password": {pass}}.Encode())
	r.RemoteAddr = client + ":41234"
	r.Header.Set("Origin", "https://studio.example")
	r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	w := httptest.NewRecorder()
	g.ServeHTTP(w, r)
	return w.Code
}

func TestThrottlesFailuresPerClient(t *testing.T) {
	g := newTestGateway(t, http.NotFoundHandler())
	for i := 0; i < loginPerClient; i++ {
		if code := loginAttemptCode(g, "203.0.113.7", "operator", "wrong"); code != 401 {
			t.Fatalf("attempt %d: got %d", i+1, code)
		}
	}
	if code := loginAttemptCode(g, "203.0.113.7", "operator", "wrong"); code != 429 {
		t.Fatalf("expected throttling, got %d", code)
	}
	// A different client must not inherit the lockout.
	if code := loginAttemptCode(g, "198.51.100.9", "operator", "wrong"); code != 401 {
		t.Fatalf("throttle leaked across clients: %d", code)
	}
}

func TestThrottleReturnsRetryAfter(t *testing.T) {
	g := newTestGateway(t, http.NotFoundHandler())
	for i := 0; i < loginPerClient; i++ {
		loginAttemptCode(g, "203.0.113.7", "operator", "wrong")
	}
	r := browserRequest("POST", "/_access/login", "username=operator&password=wrong")
	r.RemoteAddr = "203.0.113.7:41234"
	r.Header.Set("Origin", "https://studio.example")
	r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	w := httptest.NewRecorder()
	g.ServeHTTP(w, r)
	if w.Code != 429 || w.Header().Get("Retry-After") == "" {
		t.Fatalf("missing Retry-After on %d", w.Code)
	}
}

func TestSuccessfulLoginClearsClientFailures(t *testing.T) {
	g := newTestGateway(t, http.NotFoundHandler())
	for i := 0; i < loginPerClient-1; i++ {
		loginAttemptCode(g, "203.0.113.7", "operator", "wrong")
	}
	if code := loginAttemptCode(g, "203.0.113.7", "operator", "test-only-password"); code != 303 {
		t.Fatalf("valid login rejected: %d", code)
	}
	if code := loginAttemptCode(g, "203.0.113.7", "operator", "wrong"); code != 401 {
		t.Fatalf("failures were not cleared after success: %d", code)
	}
}

func pbkdf2Verifier(password string) string {
	salt := bytes.Repeat([]byte{0x5a}, 16)
	derived := pbkdf2SHA256([]byte(password), salt, 100000, sha256.Size)
	return pbkdf2Prefix + "100000$" + base64.RawURLEncoding.EncodeToString(salt) + "$" + base64.RawURLEncoding.EncodeToString(derived)
}

func TestPBKDF2CredentialAuthenticates(t *testing.T) {
	upstream := httptest.NewServer(http.NotFoundHandler())
	t.Cleanup(upstream.Close)
	g, err := NewWithCredential("https://studio.example", upstream.URL, "operator", pbkdf2Verifier("rotated-password"))
	if err != nil {
		t.Fatal(err)
	}
	if code := loginAttemptCode(g, "203.0.113.7", "operator", "rotated-password"); code != 303 {
		t.Fatalf("pbkdf2 login failed: %d", code)
	}
	other, err := NewWithCredential("https://studio.example", upstream.URL, "operator", pbkdf2Verifier("rotated-password"))
	if err != nil {
		t.Fatal(err)
	}
	if code := loginAttemptCode(other, "203.0.113.7", "operator", "rotated-passworD"); code != 401 {
		t.Fatalf("pbkdf2 accepted a wrong password: %d", code)
	}
}

func TestRejectsMalformedCredential(t *testing.T) {
	salt := base64.RawURLEncoding.EncodeToString(bytes.Repeat([]byte{1}, 16))
	digest := base64.RawURLEncoding.EncodeToString(make([]byte, 32))
	for _, encoded := range []string{
		"",
		"pbkdf2-sha256$10$" + salt + "$" + digest,
		"pbkdf2-sha256$600000$abc$def",
		"pbkdf2-sha256$999999999$" + salt + "$" + digest,
		"not-a-digest",
	} {
		if _, err := NewWithCredential("https://studio.example", "http://127.0.0.1:3789", "operator", encoded); err == nil {
			t.Fatalf("accepted malformed credential %q", encoded)
		}
	}
}

func TestSecurityHeadersOnLoginAndProxy(t *testing.T) {
	g := newTestGateway(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, "editor")
	}))
	w := request(g, "GET", "/_access/login", "", nil)
	if w.Header().Get("Strict-Transport-Security") == "" || w.Header().Get("X-Frame-Options") != "DENY" {
		t.Fatal("login response is missing transport or framing headers")
	}
	c := login(t, g)
	p := request(g, "GET", "/", "", c)
	if p.Code != 200 {
		t.Fatalf("proxy status: %d", p.Code)
	}
	if p.Header().Get("Strict-Transport-Security") == "" || p.Header().Get("X-Frame-Options") != "DENY" {
		t.Fatal("proxied response is missing transport or framing headers")
	}
	if csp := p.Header().Get("Content-Security-Policy"); csp != "frame-ancestors 'none'" {
		t.Fatalf("expected framing CSP fallback, got %q", csp)
	}
}

// TestPBKDF2MatchesPythonInstaller guards the contract with install.sh, which
// derives the same verifier with hashlib.pbkdf2_hmac.
func TestPBKDF2MatchesPythonInstaller(t *testing.T) {
	salt := bytes.Repeat([]byte{0x5a}, 16)
	got := base64.RawURLEncoding.EncodeToString(pbkdf2SHA256([]byte("interop-password"), salt, 100000, sha256.Size))
	const want = "HqR_SCnGr7PHWFMZGLd5YKrhLTrtkIQ8tU6FlM_6J6Y"
	if got != want {
		t.Fatalf("pbkdf2 mismatch: got %s want %s", got, want)
	}
}

func TestTOTPAuthRejectsMissingWrongAndReplay(t *testing.T) {
	g := newTestGateway(t, http.NotFoundHandler())
	// 20-byte RFC 4648 Base32 test secret ("12345678901234567890")
	const secretB32 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
	if err := g.SetTOTPSecret(secretB32); err != nil {
		t.Fatal(err)
	}
	// Missing TOTP code -> 401
	if code := loginAttemptCode(g, "203.0.113.8", "operator", "test-only-password"); code != 401 {
		t.Fatalf("expected 401 without totp, got %d", code)
	}
	// Compute current valid 6-digit code
	secret, _ := parseTOTPSecret(secretB32)
	validCode := totpCodeAt(secret, time.Now().Unix()/totpPeriodSec)

	postWithTOTP := func(totp string) int {
		form := url.Values{
			"username": {"operator"},
			"password": {"test-only-password"},
			"totp":     {totp},
		}.Encode()
		r := browserRequest("POST", "/_access/login", form)
		r.RemoteAddr = "203.0.113.8:41234"
		r.Header.Set("Origin", "https://studio.example")
		r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		w := httptest.NewRecorder()
		g.ServeHTTP(w, r)
		return w.Code
	}

	if code := postWithTOTP("000000"); code == 303 && validCode != "000000" {
		t.Fatalf("wrong totp accepted")
	}
	if code := postWithTOTP(validCode); code != 303 {
		t.Fatalf("valid totp rejected: %d", code)
	}
	// Replay of the exact same code in the same 30s window must be rejected
	if code := postWithTOTP(validCode); code != 401 {
		t.Fatalf("replayed totp was not rejected: %d", code)
	}
}
