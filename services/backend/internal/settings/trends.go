package settings

import (
	"encoding/json"
	"errors"
	"net/netip"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"
)

type TrendSource struct {
	ID      string `json:"id"`
	Type    string `json:"type"`
	Name    string `json:"name"`
	Enabled bool   `json:"enabled"`
	URL     string `json:"url"`
	License string `json:"license,omitempty"`
}
type TrendConfig struct {
	Revision int64         `json:"revision"`
	Sources  []TrendSource `json:"sources"`
}

// PublicReferenceURL accepts credential-free references. Fetch-time address
// checks additionally protect RSS requests, redirects and DNS resolution.
func PublicReferenceURL(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || len(raw) > 2000 || u.Hostname() == "" || u.User != nil || u.Fragment != "" || (u.Scheme != "https" && u.Scheme != "http") {
		return false
	}
	host := strings.ToLower(u.Hostname())
	if host == "localhost" || strings.HasSuffix(host, ".localhost") || strings.HasSuffix(host, ".local") {
		return false
	}
	if ip, err := netip.ParseAddr(host); err == nil && (!ip.IsGlobalUnicast() || ip.IsPrivate() || ip.IsLoopback() || ip.IsLinkLocalUnicast()) {
		return false
	}
	for key := range u.Query() {
		switch strings.ToLower(key) {
		case "key", "api_key", "apikey", "token", "access_token", "password", "secret", "authorization", "signature":
			return false
		}
	}
	return true
}
func (s *Store) TrendConfig() (TrendConfig, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	result := TrendConfig{Revision: s.value.TrendRevision, Sources: []TrendSource{}}
	if len(s.value.TrendSources) > 0 && string(s.value.TrendSources) != "null" {
		if err := json.Unmarshal(s.value.TrendSources, &result.Sources); err != nil {
			return result, errors.New("热点来源配置格式损坏，请在后台重新保存")
		}
	}
	if result.Sources == nil {
		result.Sources = []TrendSource{}
	}
	return result, nil
}
func (s *Store) UpdateTrendSources(revision int64, sources []TrendSource) (TrendConfig, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if revision != s.value.TrendRevision {
		return TrendConfig{}, errors.New("热点配置已变化，请刷新后再保存")
	}
	if len(sources) > 20 {
		return TrendConfig{}, errors.New("最多配置20个热点来源")
	}
	ids := map[string]bool{}
	for i := range sources {
		p := &sources[i]
		p.Name = strings.TrimSpace(p.Name)
		p.URL = strings.TrimSpace(p.URL)
		p.License = strings.TrimSpace(p.License)
		if !providerID.MatchString(p.ID) || len(p.ID) > 100 || ids[p.ID] || p.Name == "" || utf8.RuneCountInString(p.Name) > 100 || utf8.RuneCountInString(p.License) > 500 || (p.Type != "rss" && p.Type != "manual" && p.Type != "bilibili") || (p.Type != "manual" && !PublicReferenceURL(p.URL)) || (p.Type == "manual" && p.URL != "" && !PublicReferenceURL(p.URL)) {
			return TrendConfig{}, errors.New("热点来源名称、类型或无凭据HTTP(S)地址无效")
		}
		ids[p.ID] = true
	}
	if sources == nil {
		sources = []TrendSource{}
	}
	next := clone(s.value)
	next.TrendSources, _ = json.Marshal(sources)
	next.TrendRevision++
	next.TrendUpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
	data, err := json.MarshalIndent(next, "", "  ")
	if err != nil {
		return TrendConfig{}, err
	}
	if err = s.write(s.file, data); err != nil {
		return TrendConfig{}, errors.New("热点配置保存失败，原配置保持")
	}
	s.value = next
	return TrendConfig{next.TrendRevision, sources}, nil
}
