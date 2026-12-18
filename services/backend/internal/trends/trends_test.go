package trends

import (
	"auto-studio/backend/internal/settings"
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
)

const rssFixture = `<?xml version="1.0"?><rss version="2.0"><channel><title>Explicit fixture</title><item><title>明确订阅夹具</title><link>https://example.com/item</link><guid>fixture-one</guid><description><![CDATA[<p>真实HTTP返回的测试摘要</p>]]></description><pubDate>Mon, 01 Jan 2024 12:00:00 +0000</pubDate><category>测试</category></item></channel></rss>`

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func fixture(t *testing.T) (*Store, *settings.Store, string) {
	t.Helper()
	dir := t.TempDir()
	config, err := settings.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	_, err = config.UpdateTrendSources(0, []settings.TrendSource{{ID: "fixture", Type: "rss", Name: "明确RSS夹具", Enabled: true, URL: "https://feed.example.test/rss", License: "明确测试内容"}})
	if err != nil {
		t.Fatal(err)
	}
	store, err := Open(dir, config)
	if err != nil {
		t.Fatal(err)
	}
	return store, config, dir
}
func connectFixture(t *testing.T, s *Store, handler http.HandlerFunc) {
	t.Helper()
	upstream := httptest.NewServer(handler)
	t.Cleanup(upstream.Close)
	base, _ := url.Parse(upstream.URL)
	// Only this test rewrites a public-looking fixture address to httptest.
	s.client = &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		copy := r.Clone(r.Context())
		u := *r.URL
		u.Scheme = base.Scheme
		u.Host = base.Host
		copy.URL = &u
		return http.DefaultTransport.RoundTrip(copy)
	})}
}
func TestCollectPersistenceCurationAndFailure(t *testing.T) {
	s, config, dir := fixture(t)
	var fail atomic.Bool
	var calls atomic.Int64
	connectFixture(t, s, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if fail.Load() {
			http.Error(w, "explicit fixture failure", 502)
			return
		}
		io.WriteString(w, rssFixture)
	})
	before := config.Snapshot()
	library, err := s.Collect(context.Background(), "fixture")
	if err != nil {
		t.Fatal(err)
	}
	if len(library.Items) != 1 || library.Items[0].Summary != "真实HTTP返回的测试摘要" || library.Items[0].PublishedAt == nil || *library.Items[0].PublishedAt != "2024-01-01T12:00:00Z" || library.Items[0].Heat.Value != nil || library.Sources[0].Collecting {
		t.Fatalf("invalid result: %+v", library)
	}
	id := library.Items[0].ID
	revision := library.Revision
	edited, err := s.Record(RecordInput{Revision: &revision, ID: id, Title: "人工校对标题", Summary: "人工校对摘要", URL: "https://example.com/item"})
	if err != nil {
		t.Fatal(err)
	}
	yes := true
	edited, err = s.Flags(id, FlagsInput{Revision: edited.Revision, Favorite: &yes, Archived: &yes})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.Flags(id, FlagsInput{Revision: revision, Excluded: &yes}); err == nil {
		t.Fatal("accepted stale revision")
	}
	library, err = s.Collect(context.Background(), "fixture")
	if err != nil {
		t.Fatal(err)
	}
	if len(library.Items) != 1 || library.Items[0].Summary != "人工校对摘要" || !library.Items[0].Favorite || !library.Items[0].Archived {
		t.Fatal("collection lost curated state")
	}
	visible, _ := s.Snapshot(false)
	if len(visible.Items) != 0 {
		t.Fatal("archived item leaked to app")
	}
	fail.Store(true)
	_, err = s.Collect(context.Background(), "fixture")
	if err == nil {
		t.Fatal("failed collection succeeded")
	}
	if calls.Load() != 3 {
		t.Fatal("automatic retry occurred")
	}
	reopened, err := Open(dir, config)
	if err != nil {
		t.Fatal(err)
	}
	restored, _ := reopened.Snapshot(true)
	if len(restored.Items) != 1 || restored.Sources[0].Status != "failed" || restored.Sources[0].LastSuccessAt == nil || restored.Items[0].Summary != "人工校对摘要" {
		t.Fatal("restart lost results or last success")
	}
	after := config.Snapshot()
	if string(before.TrendSources) != string(after.TrendSources) || before.BudgetSpent != after.BudgetSpent {
		t.Fatal("collection modified model settings")
	}
	if _, err = os.Stat(filepath.Join(dir, "projects")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("collector opened project storage")
	}
}
func TestPublicAddressPolicyAndMalformedFeeds(t *testing.T) {
	for _, raw := range []string{"127.0.0.1", "10.0.0.1", "169.254.169.254", "100.64.1.1", "198.18.0.1", "::1", "::ffff:127.0.0.1", "fc00::1"} {
		if publicIP(netip.MustParseAddr(raw)) {
			t.Fatal("private address accepted", raw)
		}
	}
	if !publicIP(netip.MustParseAddr("8.8.8.8")) {
		t.Fatal("public address rejected")
	}
	for _, raw := range []string{"http://localhost/feed", "http://127.0.0.1/feed", "https://u:p@example.com/feed", "https://example.com/feed?api_key=secret", "file:///tmp/feed"} {
		if settings.PublicReferenceURL(raw) {
			t.Fatal("unsafe URL accepted", raw)
		}
	}
	source := settings.TrendSource{ID: "fixture", Name: "fixture", URL: "https://example.com/feed"}
	for _, raw := range []string{"<html>login</html>", "<rss><channel><item>", "<rss><channel/></rss>"} {
		if _, err := decodeFeed([]byte(raw), source, "explicit"); err == nil {
			t.Fatal("invalid feed accepted")
		}
	}
	atom := `<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>one</id><title>Atom fixture</title><link href="/post"/><summary>Fixture summary</summary><updated>2024-01-01T00:00:00Z</updated></entry></feed>`
	items, err := decodeFeed([]byte(atom), source, "explicit")
	if err != nil || len(items) != 1 || items[0].URL != "https://example.com/post" {
		t.Fatal("Atom mapping failed", err)
	}
	client := publicClient()
	req, _ := http.NewRequest("GET", "http://127.0.0.1/", nil)
	if client.CheckRedirect(req, []*http.Request{{}}) == nil {
		t.Fatal("private redirect accepted")
	}
}
func TestConfigChangedAndWriteFailureKeepData(t *testing.T) {
	s, config, _ := fixture(t)
	started := make(chan struct{})
	release := make(chan struct{})
	connectFixture(t, s, func(w http.ResponseWriter, r *http.Request) { close(started); <-release; io.WriteString(w, rssFixture) })
	result := make(chan error, 1)
	go func() { _, err := s.Collect(context.Background(), "fixture"); result <- err }()
	<-started
	cfg, _ := config.TrendConfig()
	cfg.Sources[0].URL = "https://changed.example.test/feed"
	if _, err := s.SaveConfig(cfg.Revision, cfg.Sources); err != nil {
		t.Fatal(err)
	}
	close(release)
	if err := <-result; err == nil {
		t.Fatal("stale source result was applied")
	}
	library, _ := s.Snapshot(true)
	if len(library.Items) != 0 {
		t.Fatal("stale data persisted")
	}
	originalWrite := s.write
	s.write = func(string, []byte) error { return errors.New("explicit disk failure") }
	_, err := s.Record(RecordInput{Title: "fixture", URL: "https://example.com/manual"})
	if err == nil {
		t.Fatal("disk failure hidden")
	}
	after, _ := s.Snapshot(true)
	if len(after.Items) != 0 || after.Revision != library.Revision {
		t.Fatal("failed save published")
	}
	s.write = originalWrite
	cfg, _ = s.Config()
	if _, err = s.SaveConfig(cfg.Revision-1, cfg.Sources); err == nil {
		t.Fatal("stale source config accepted")
	}
}
func TestBodyLimitAndManualSource(t *testing.T) {
	s, cfg, _ := fixture(t)
	connectFixture(t, s, func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, strings.Repeat("x", (2<<20)+1)) })
	if _, err := s.Collect(context.Background(), "fixture"); err == nil {
		t.Fatal("oversized feed accepted")
	}
	current, _ := cfg.TrendConfig()
	current.Sources = append(current.Sources, settings.TrendSource{ID: "manual_reference", Name: "人工参考", Type: "manual", Enabled: true, License: "操作者声明"})
	if _, err := s.SaveConfig(current.Revision, current.Sources); err != nil {
		t.Fatal(err)
	}
	library, err := s.Record(RecordInput{SourceID: "manual_reference", Title: "Explicit manual fixture", URL: "https://example.com/manual"})
	if err != nil || library.Items[0].SourceName != "人工参考" || library.Items[0].License != "操作者声明" {
		t.Fatal("manual source not bound", err)
	}
}
