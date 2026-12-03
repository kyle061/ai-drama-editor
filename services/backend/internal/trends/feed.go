package trends

import (
	"auto-studio/backend/internal/settings"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/xml"
	"errors"
	"fmt"
	"html"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

func publicIP(ip netip.Addr) bool {
	ip = ip.Unmap()
	if !ip.IsValid() || !ip.IsGlobalUnicast() || ip.IsPrivate() || ip.IsLoopback() || ip.IsLinkLocalUnicast() {
		return false
	}
	for _, cidr := range []string{"100.64.0.0/10", "198.18.0.0/15", "192.0.0.0/24", "192.0.2.0/24", "198.51.100.0/24", "203.0.113.0/24", "240.0.0.0/4"} {
		if netip.MustParsePrefix(cidr).Contains(ip) {
			return false
		}
	}
	return true
}
func publicClient() *http.Client {
	transport := &http.Transport{Proxy: nil, MaxIdleConns: 2, IdleConnTimeout: 30 * time.Second, TLSHandshakeTimeout: 8 * time.Second, ResponseHeaderTimeout: 10 * time.Second}
	transport.DialContext = func(ctx context.Context, network, address string) (net.Conn, error) {
		host, port, err := net.SplitHostPort(address)
		if err != nil {
			return nil, err
		}
		ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
		if err != nil || len(ips) == 0 {
			return nil, errors.New("公开来源地址无法解析")
		}
		for _, ip := range ips {
			if !publicIP(ip) {
				return nil, errors.New("热点采集仅允许公开互联网地址")
			}
		}
		var last error
		for _, ip := range ips {
			conn, e := (&net.Dialer{Timeout: 5 * time.Second}).DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
			if e == nil {
				return conn, nil
			}
			last = e
		}
		return nil, last
	}
	return &http.Client{Transport: transport, Timeout: 15 * time.Second, CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) > 3 || !settings.PublicReferenceURL(req.URL.String()) {
			return errors.New("来源重定向无效或次数过多")
		}
		return nil
	}}
}

type feedItem struct {
	Title       string   `xml:"title"`
	Link        string   `xml:"link"`
	GUID        string   `xml:"guid"`
	Description string   `xml:"description"`
	Date        string   `xml:"pubDate"`
	Categories  []string `xml:"category"`
}
type atomText struct {
	Text string `xml:",innerxml"`
}
type atomEntry struct {
	ID    string `xml:"id"`
	Title string `xml:"title"`
	Links []struct {
		Href string `xml:"href,attr"`
		Rel  string `xml:"rel,attr"`
	} `xml:"link"`
	Summary    atomText `xml:"summary"`
	Content    atomText `xml:"content"`
	Published  string   `xml:"published"`
	Updated    string   `xml:"updated"`
	Categories []struct {
		Term string `xml:"term,attr"`
	} `xml:"category"`
}

var markup = regexp.MustCompile(`<[^>]*>`)

func clean(s string, limit int) string {
	s = strings.Join(strings.Fields(html.UnescapeString(markup.ReplaceAllString(s, " "))), " ")
	runes := []rune(s)
	if len(runes) > limit {
		s = string(runes[:limit])
	}
	return s
}
func stampDate(raw string) *string {
	for _, layout := range []string{time.RFC3339Nano, time.RFC1123Z, time.RFC1123, time.RFC822Z, time.RFC822, "2006-01-02"} {
		if t, e := time.Parse(layout, strings.TrimSpace(raw)); e == nil {
			value := t.UTC().Format(time.RFC3339)
			return &value
		}
	}
	return nil
}
func stableID(value string) string {
	sum := sha256.Sum256([]byte(value))
	return hex.EncodeToString(sum[:16])
}
func decodeFeed(data []byte, source settings.TrendSource, collected string) ([]Record, error) {
	if !utf8.Valid(data) {
		return nil, errors.New("订阅需要使用UTF-8编码")
	}
	var feed struct {
		XMLName xml.Name
		Items   []feedItem  `xml:"channel>item"`
		Entries []atomEntry `xml:"entry"`
	}
	decoder := xml.NewDecoder(bytes.NewReader(data))
	if err := decoder.Decode(&feed); err != nil {
		return nil, errors.New("来源未返回完整RSS/Atom文档")
	}
	var trailing struct{}
	if decoder.Decode(&trailing) != io.EOF {
		return nil, errors.New("订阅文档包含无效尾随内容")
	}
	if feed.XMLName.Local != "rss" && feed.XMLName.Local != "feed" {
		return nil, errors.New("当前支持RSS 2.0或Atom订阅，请核对来源格式")
	}
	result := []Record{}
	seen := map[string]bool{}
	appendItem := func(title, summary, link, id, date string, tags []string) {
		title = clean(title, 300)
		summary = clean(summary, 3000)
		if title == "" || !settings.PublicReferenceURL(link) {
			return
		}
		if id == "" {
			id = link
		}
		recordID := "trend_" + stableID(source.ID+"|"+id)
		if seen[recordID] {
			return
		}
		seen[recordID] = true
		normalized := []string{}
		for _, t := range tags {
			if t = clean(t, 100); t != "" && len(normalized) < 20 {
				normalized = append(normalized, t)
			}
		}
		var category *string
		if len(normalized) > 0 {
			category = &normalized[0]
		}
		result = append(result, Record{ID: recordID, SourceID: source.ID, SourceItemID: clean(id, 2000), Title: title, Summary: summary, SummaryOrigin: "source", SourceName: source.Name, URL: link, PublishedAt: stampDate(date), CollectedAt: collected, Keywords: normalized, Tags: normalized, Category: category, Heat: Heat{Metric: "来源未提供", Value: nil}, HeatHistory: []HeatPoint{}, License: source.License})
	}
	if feed.XMLName.Local == "rss" {
		for _, item := range feed.Items {
			if len(result) >= 100 {
				break
			}
			appendItem(item.Title, item.Description, strings.TrimSpace(item.Link), item.GUID, item.Date, item.Categories)
		}
	} else {
		for _, item := range feed.Entries {
			if len(result) >= 100 {
				break
			}
			link := ""
			for _, candidate := range item.Links {
				if candidate.Rel == "" || candidate.Rel == "alternate" {
					link = candidate.Href
					break
				}
			}
			if parsed, e := url.Parse(link); e == nil {
				base, _ := url.Parse(source.URL)
				link = base.ResolveReference(parsed).String()
			}
			summary := item.Summary.Text
			if summary == "" {
				summary = item.Content.Text
			}
			date := item.Published
			if date == "" {
				date = item.Updated
			}
			tags := []string{}
			for _, t := range item.Categories {
				tags = append(tags, t.Term)
			}
			appendItem(item.Title, summary, link, item.ID, date, tags)
		}
	}
	if len(result) == 0 {
		return nil, errors.New("订阅中没有可用的标题和公开来源链接")
	}
	return result, nil
}
func (s *Store) fetch(ctx context.Context, source settings.TrendSource) ([]Record, error) {
	if !settings.PublicReferenceURL(source.URL) {
		return nil, errors.New("来源地址无效")
	}
	req, err := http.NewRequestWithContext(ctx, "GET", source.URL, nil)
	if err != nil {
		return nil, errors.New("来源地址无效")
	}
	req.Header.Set("User-Agent", "AI-Auto-Studio/0.3 RSS-Reader")
	req.Header.Set("Accept", "application/rss+xml, application/atom+xml, application/xml, text/xml")
	response, err := s.client.Do(req)
	if err != nil {
		return nil, errors.New("来源连接失败或已超时，请核对公开地址后手动重试")
	}
	defer response.Body.Close()
	if response.StatusCode != 200 {
		return nil, fmt.Errorf("来源返回HTTP %d，请核对订阅地址后手动重试", response.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, (2<<20)+1))
	if err != nil || len(data) > 2<<20 {
		return nil, errors.New("订阅读取失败或超过2MB限制")
	}
	return decodeFeed(data, source, now())
}
