package aggregator

import (
	"context"
	"fmt"
	"math"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"

	"music-aggregator/internal/cache"
	"music-aggregator/internal/model"
	"music-aggregator/internal/source"
)

// Config configures the music Aggregator service.
type Config struct {
	Sources       []source.Source
	Lyrics        source.LyricsProvider
	CacheTTL      time.Duration
	MaxConcurrent int
	SourceTimeout time.Duration
}

// Aggregator fans out search requests across music sources with per-source timeouts,
// TTL + singleflight caching, CJK fallback, and license/BPM filtering.
type Aggregator struct {
	sources       map[string]source.Source
	sourceOrder   []string
	lyrics        source.LyricsProvider
	searchCache   *cache.TTLCache[model.SearchResponse]
	sourceTimeout time.Duration
}

// New constructs an Aggregator with the provided configuration.
func New(cfg Config) *Aggregator {
	timeout := cfg.SourceTimeout
	if timeout <= 0 {
		timeout = source.DefaultSourceTimeout
	}
	srcMap := make(map[string]source.Source, len(cfg.Sources))
	order := make([]string, 0, len(cfg.Sources))
	for _, s := range cfg.Sources {
		if s == nil {
			continue
		}
		name := strings.ToLower(strings.TrimSpace(s.Name()))
		if _, exists := srcMap[name]; !exists {
			order = append(order, name)
		}
		srcMap[name] = s
	}
	return &Aggregator{
		sources:       srcMap,
		sourceOrder:   order,
		lyrics:        cfg.Lyrics,
		searchCache:   cache.New[model.SearchResponse](cfg.CacheTTL, cfg.MaxConcurrent),
		sourceTimeout: timeout,
	}
}

// Search queries enabled sources concurrently, applies filters & CJK fallback, and caches results (FR-M02/M04/M07/M13/M14/NFR-13).
func (a *Aggregator) Search(ctx context.Context, q model.SearchQuery) (model.SearchResponse, error) {
	if q.Limit <= 0 {
		q.Limit = 10
	}
	if q.Limit > 50 {
		q.Limit = 50
	}

	cacheKey := buildSearchCacheKey(q)
	resp, hit, err := a.searchCache.GetOrDo(cacheKey, func() (model.SearchResponse, error) {
		return a.executeSearch(ctx, q)
	})
	if err != nil {
		return model.SearchResponse{}, err
	}
	resp.CacheHit = hit
	return resp, nil
}

func (a *Aggregator) executeSearch(ctx context.Context, q model.SearchQuery) (model.SearchResponse, error) {
	selected := a.resolveSources(q)
	queriedSet := make(map[string]bool, len(selected))
	for _, s := range selected {
		queriedSet[strings.ToLower(s.Name())] = true
	}

	tracks, partialSources := a.fanOutSearch(ctx, selected, q.Query, q.Limit)

	// FR-M07: CJK query fallback — if query has CJK characters and Audius returned fewer than 2 tracks,
	// ensure ccMixter and Internet Archive are queried as fallback sources.
	if ContainsCJK(q.Query) {
		audiusCount := 0
		for _, tr := range tracks {
			if tr.Source == "audius" {
				audiusCount++
			}
		}
		if audiusCount < 2 {
			var fallback []source.Source
			for _, fbName := range []string{"ccmixter", "archive"} {
				if !queriedSet[fbName] {
					if fbSrc, ok := a.sources[fbName]; ok {
						fallback = append(fallback, fbSrc)
						queriedSet[fbName] = true
					}
				}
			}
			if len(fallback) > 0 {
				fbTracks, fbPartial := a.fanOutSearch(ctx, fallback, q.Query, q.Limit)
				tracks = append(tracks, fbTracks...)
				partialSources = append(partialSources, fbPartial...)
			}
		}
	}

	filtered := filterTracks(tracks, q)
	deduped := dedupeAndSortTracks(filtered)

	now := time.Now().UTC().Format(time.RFC3339)
	for i := range deduped {
		deduped[i].CachedAt = now
	}

	sort.Strings(partialSources)
	partialSources = dedupeStrings(partialSources)
	warning := ""
	if len(partialSources) > 0 {
		warning = "部分来源不可用"
	}

	return model.SearchResponse{
		Query:          q.Query,
		Results:        deduped,
		PartialSources: partialSources,
		PartialWarning: warning,
		CachedAt:       now,
		CacheHit:       false,
	}, nil
}

func (a *Aggregator) resolveSources(q model.SearchQuery) []source.Source {
	allowSelfHosted := q.EnableSelfHosted && q.SelfHostedAck
	if len(q.Sources) > 0 {
		out := make([]source.Source, 0, len(q.Sources))
		seen := make(map[string]bool)
		for _, rawName := range q.Sources {
			name := strings.ToLower(strings.TrimSpace(rawName))
			if name == "" || seen[name] {
				continue
			}
			if name == "selfhosted" && !allowSelfHosted {
				continue
			}
			if src, ok := a.sources[name]; ok {
				if sh, isSH := src.(*source.SelfHostedSource); isSH && !sh.IsActive() {
					continue
				}
				seen[name] = true
				out = append(out, src)
			}
		}
		return out
	}

	out := make([]source.Source, 0, len(a.sourceOrder))
	for _, name := range a.sourceOrder {
		if name == "selfhosted" && !allowSelfHosted {
			continue
		}
		src := a.sources[name]
		if sh, isSH := src.(*source.SelfHostedSource); isSH && !sh.IsActive() {
			continue
		}
		out = append(out, src)
	}
	return out
}

func (a *Aggregator) fanOutSearch(ctx context.Context, sources []source.Source, query string, limit int) ([]model.MusicTrack, []string) {
	type sourceResult struct {
		name   string
		tracks []model.MusicTrack
		err    error
	}

	resCh := make(chan sourceResult, len(sources))
	var wg sync.WaitGroup

	for _, src := range sources {
		wg.Add(1)
		go func(s source.Source) {
			defer wg.Done()
			sctx, cancel := context.WithTimeout(ctx, a.sourceTimeout)
			defer cancel()

			doneCh := make(chan sourceResult, 1)
			go func() {
				trs, err := s.Search(sctx, query, limit)
				doneCh <- sourceResult{name: s.Name(), tracks: trs, err: err}
			}()

			select {
			case r := <-doneCh:
				resCh <- r
			case <-sctx.Done():
				resCh <- sourceResult{name: s.Name(), err: sctx.Err()}
			}
		}(src)
	}

	wg.Wait()
	close(resCh)

	var allTracks []model.MusicTrack
	var partial []string
	for r := range resCh {
		if r.err != nil {
			partial = append(partial, r.name)
			continue
		}
		allTracks = append(allTracks, r.tracks...)
	}
	return allTracks, partial
}

// GetTrack fetches normalized track details from a specific source.
func (a *Aggregator) GetTrack(ctx context.Context, sourceName, id string) (*model.MusicTrack, error) {
	name := strings.ToLower(strings.TrimSpace(sourceName))
	src, ok := a.sources[name]
	if !ok {
		return nil, fmt.Errorf("unknown source: %s", sourceName)
	}
	sctx, cancel := context.WithTimeout(ctx, a.sourceTimeout)
	defer cancel()
	return src.GetTrack(sctx, id)
}

// StreamURL resolves a direct upstream stream URL for a source/id pair.
func (a *Aggregator) StreamURL(sourceName, id string) (string, bool) {
	name := strings.ToLower(strings.TrimSpace(sourceName))
	src, ok := a.sources[name]
	if !ok {
		return "", false
	}
	return src.StreamURL(id), true
}

// SearchLyrics queries the configured LyricsProvider (LRCLIB).
func (a *Aggregator) SearchLyrics(ctx context.Context, track, artist string, synced bool) ([]model.LyricsResult, error) {
	if a.lyrics == nil {
		return nil, fmt.Errorf("lyrics provider not configured")
	}
	sctx, cancel := context.WithTimeout(ctx, a.sourceTimeout)
	defer cancel()
	return a.lyrics.SearchLyrics(sctx, track, artist, synced)
}

// Recommend returns commercial-only (Level A/B) candidate tracks ordered by BPM proximity (FR-M08).
func (a *Aggregator) Recommend(ctx context.Context, query, mood string, targetBPM float64, limit int) (model.SearchResponse, error) {
	if strings.TrimSpace(query) == "" {
		if strings.TrimSpace(mood) != "" {
			query = mood
		} else {
			query = "lofi"
		}
	}
	resp, err := a.Search(ctx, model.SearchQuery{
		Query:          query,
		Mood:           mood,
		Limit:          limit,
		CommercialOnly: true,
	})
	if err != nil {
		return model.SearchResponse{}, err
	}
	if targetBPM > 0 && len(resp.Results) > 1 {
		sort.SliceStable(resp.Results, func(i, j int) bool {
			di := bpmDistance(resp.Results[i].BPM, targetBPM)
			dj := bpmDistance(resp.Results[j].BPM, targetBPM)
			return di < dj
		})
	}
	return resp, nil
}

func bpmDistance(bpm, target float64) float64 {
	if bpm <= 0 {
		return 1e9
	}
	return math.Abs(bpm - target)
}

func filterTracks(tracks []model.MusicTrack, q model.SearchQuery) []model.MusicTrack {
	out := make([]model.MusicTrack, 0, len(tracks))
	moodLower := strings.ToLower(strings.TrimSpace(q.Mood))

	for _, tr := range tracks {
		if tr.BPM <= 0 && tr.BPMLabel == "" {
			tr.BPMLabel = "未知"
		}

		// FR-M04: commercial_only keeps only Level A & Level B
		if q.CommercialOnly && !tr.CanExport {
			continue
		}

		// FR-M04: BPM range filter — tracks without BPM (BPM == 0) are labeled "未知" and NOT mistakenly deleted.
		if tr.BPM > 0 {
			if q.BPMMin > 0 && tr.BPM < q.BPMMin {
				continue
			}
			if q.BPMMax > 0 && tr.BPM > q.BPMMax {
				continue
			}
		}

		if moodLower != "" {
			haystack := strings.ToLower(tr.Mood + " " + tr.Genre + " " + tr.Title)
			if !strings.Contains(haystack, moodLower) {
				continue
			}
		}

		out = append(out, tr)
	}
	return out
}

func dedupeAndSortTracks(tracks []model.MusicTrack) []model.MusicTrack {
	seen := make(map[string]bool, len(tracks))
	out := make([]model.MusicTrack, 0, len(tracks))
	for _, tr := range tracks {
		if seen[tr.ID] {
			continue
		}
		seen[tr.ID] = true
		out = append(out, tr)
	}
	sort.SliceStable(out, func(i, j int) bool {
		return licenseRank(out[i].LicenseLevel) < licenseRank(out[j].LicenseLevel)
	})
	return out
}

func licenseRank(l model.LicenseLevel) int {
	switch l {
	case model.LevelA:
		return 0
	case model.LevelB:
		return 1
	case model.LevelC:
		return 2
	case model.LevelD:
		return 3
	default:
		return 4
	}
}

// ContainsCJK reports whether s contains Chinese, Japanese, or Korean characters (FR-M07).
func ContainsCJK(s string) bool {
	for _, r := range s {
		if unicode.Is(unicode.Han, r) ||
			unicode.Is(unicode.Hiragana, r) ||
			unicode.Is(unicode.Katakana, r) ||
			unicode.Is(unicode.Hangul, r) {
			return true
		}
	}
	return false
}

func buildSearchCacheKey(q model.SearchQuery) string {
	srcs := append([]string(nil), q.Sources...)
	for i := range srcs {
		srcs[i] = strings.ToLower(strings.TrimSpace(srcs[i]))
	}
	sort.Strings(srcs)
	return fmt.Sprintf("q=%s|lim=%d|bmin=%.2f|bmax=%.2f|comm=%t|mood=%s|src=%s|sh=%t|ack=%t",
		strings.ToLower(strings.TrimSpace(q.Query)),
		q.Limit,
		q.BPMMin,
		q.BPMMax,
		q.CommercialOnly,
		strings.ToLower(strings.TrimSpace(q.Mood)),
		strings.Join(srcs, ","),
		q.EnableSelfHosted,
		q.SelfHostedAck,
	)
}

func dedupeStrings(in []string) []string {
	if len(in) == 0 {
		return nil
	}
	out := make([]string, 0, len(in))
	for i, s := range in {
		if i > 0 && in[i-1] == s {
			continue
		}
		out = append(out, s)
	}
	return out
}
