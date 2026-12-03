// Package trends owns the existing trends.json. It never opens an editor Store
// or AI credentials. Collection is explicit, bounded and never automatically retried.
package trends

import "auto-studio/backend/internal/settings"

type SourceState struct {
	settings.TrendSource
	LastSuccessAt *string `json:"lastSuccessAt"`
	LastAttemptAt *string `json:"lastAttemptAt"`
	LastError     *string `json:"lastError"`
	Status        string  `json:"status"`
	Collecting    bool    `json:"collecting,omitempty"`
}
type Heat struct {
	Metric string   `json:"metric"`
	Value  *float64 `json:"value"`
}
type HeatPoint struct {
	At    string   `json:"at"`
	Value *float64 `json:"value"`
}
type Record struct {
	ID            string      `json:"id"`
	SourceID      string      `json:"sourceId"`
	SourceItemID  string      `json:"sourceItemId"`
	Title         string      `json:"title"`
	Keywords      []string    `json:"keywords"`
	Summary       string      `json:"summary"`
	SummaryOrigin string      `json:"summaryOrigin"`
	SourceName    string      `json:"sourceName"`
	URL           string      `json:"url"`
	PublishedAt   *string     `json:"publishedAt"`
	CollectedAt   string      `json:"collectedAt"`
	Region        *string     `json:"region"`
	Category      *string     `json:"category"`
	Heat          Heat        `json:"heat"`
	HeatHistory   []HeatPoint `json:"heatHistory"`
	Tags          []string    `json:"tags"`
	Favorite      bool        `json:"favorite"`
	Archived      bool        `json:"archived"`
	Excluded      bool        `json:"excluded"`
	License       string      `json:"license,omitempty"`
}
type Audit struct {
	At     string `json:"at"`
	Action string `json:"action"`
	Target string `json:"target"`
	Count  int    `json:"count"`
}
type Library struct {
	Revision int64         `json:"revision"`
	Sources  []SourceState `json:"sources"`
	Items    []Record      `json:"items"`
	Audit    []Audit       `json:"audit,omitempty"`
}
type RecordInput struct {
	SourceID string `json:"sourceId,omitempty"`
	Revision *int64 `json:"revision,omitempty"`
	ID       string `json:"id,omitempty"`
	Title    string `json:"title"`
	Summary  string `json:"summary"`
	URL      string `json:"url"`
}
type FlagsInput struct {
	Revision int64 `json:"revision"`
	Favorite *bool `json:"favorite,omitempty"`
	Archived *bool `json:"archived,omitempty"`
	Excluded *bool `json:"excluded,omitempty"`
}
