// Package settings owns service configuration and per-provider data grants.
// It reads the existing settings.json format without creating another authority.
package settings

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
)

type Grant struct {
	Text   bool `json:"text"`
	Audio  bool `json:"audio"`
	Frames bool `json:"frames"`
	Video  bool `json:"video"`
}

func (g *Grant) UnmarshalJSON(data []byte) error {
	var value struct {
		Text   *bool `json:"text"`
		Audio  *bool `json:"audio"`
		Frames *bool `json:"frames"`
		Video  *bool `json:"video"`
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&value); err != nil {
		return err
	}
	if value.Text == nil || value.Audio == nil || value.Frames == nil || value.Video == nil {
		return errors.New("服务授权必须包含 text/audio/frames/video 四个布尔值")
	}
	*g = Grant{*value.Text, *value.Audio, *value.Frames, *value.Video}
	return nil
}

type Scope struct {
	AllowText             bool             `json:"allowText"`
	AllowAudio            bool             `json:"allowAudio"`
	AllowFrames           bool             `json:"allowFrames"`
	AllowVideo            bool             `json:"allowVideo"`
	AuthorizedProviderIDs []string         `json:"authorizedProviderIds"`
	ProviderPermissions   map[string]Grant `json:"providerPermissions,omitempty"`
}

// MarshalJSON preserves an explicitly empty granular map: it must deny all,
// rather than being omitted and interpreted as an old global grant.
func (s Scope) MarshalJSON() ([]byte, error) {
	type plain Scope
	data, err := json.Marshal(plain(s))
	if err != nil || s.ProviderPermissions == nil {
		return data, err
	}
	var result map[string]json.RawMessage
	if err = json.Unmarshal(data, &result); err != nil {
		return nil, err
	}
	result["providerPermissions"], err = json.Marshal(s.ProviderPermissions)
	if err != nil {
		return nil, err
	}
	return json.Marshal(result)
}

func (s Scope) Permissions(id string) Grant {
	if s.ProviderPermissions != nil {
		return s.ProviderPermissions[id]
	}
	for _, allowed := range s.AuthorizedProviderIDs {
		if allowed == id {
			return Grant{s.AllowText, s.AllowAudio, s.AllowFrames, s.AllowVideo}
		}
	}
	return Grant{}
}

func normalize(s Scope) Scope {
	if s.ProviderPermissions == nil {
		return s
	}
	s.AllowText, s.AllowAudio, s.AllowFrames, s.AllowVideo = false, false, false, false
	s.AuthorizedProviderIDs = []string{}
	for id, grant := range s.ProviderPermissions {
		s.AllowText = s.AllowText || grant.Text
		s.AllowAudio = s.AllowAudio || grant.Audio
		s.AllowFrames = s.AllowFrames || grant.Frames
		s.AllowVideo = s.AllowVideo || grant.Video
		if grant.Text || grant.Audio || grant.Frames || grant.Video {
			s.AuthorizedProviderIDs = append(s.AuthorizedProviderIDs, id)
		}
	}
	return s
}

func merge(current, incoming Scope, providers []Provider) Scope {
	if incoming.ProviderPermissions != nil {
		return normalize(incoming)
	}
	if current.ProviderPermissions == nil {
		return incoming
	}
	grants := make(map[string]Grant)
	for _, provider := range providers {
		a, b := current.Permissions(provider.ID), incoming.Permissions(provider.ID)
		grants[provider.ID] = Grant{a.Text && b.Text, a.Audio && b.Audio, a.Frames && b.Frames, a.Video && b.Video}
	}
	incoming.ProviderPermissions = grants
	return normalize(incoming)
}

type Provider struct {
	ID                      string   `json:"id"`
	Kind                    string   `json:"kind"`
	Name                    string   `json:"name"`
	BaseURL                 string   `json:"baseUrl"`
	Model                   string   `json:"model"`
	TimeoutMS               int      `json:"timeoutMs"`
	Concurrency             int      `json:"concurrency"`
	Enabled                 bool     `json:"enabled"`
	SupportsSpeech          bool     `json:"supportsSpeech,omitempty"`
	SupportsImageGeneration bool     `json:"supportsImageGeneration,omitempty"`
	ImageModel              string   `json:"imageModel,omitempty"`
	PricePerSecond          *float64 `json:"pricePerSecond,omitempty"`
}

type Settings struct {
	Providers            []Provider        `json:"providers"`
	Assignments          map[string]string `json:"assignments"`
	DataScope            Scope             `json:"dataScope"`
	BudgetLimit          *float64          `json:"budgetLimit"`
	BudgetSpent          float64           `json:"budgetSpent"`
	AnimationMS          int               `json:"animationMs"`
	ExecutionMode        string            `json:"executionMode"`
	TrendSources         json.RawMessage   `json:"trendSources"`
	TrendRevision        int64             `json:"trendRevision,omitempty"`
	TrendUpdatedAt       string            `json:"trendUpdatedAt,omitempty"`
	VerifiedCapabilities json.RawMessage   `json:"verifiedCapabilities"`
}

func Default() Settings {
	definitions := [][4]string{
		{"openai", "OpenAI", "openai", "https://api.openai.com/v1"},
		{"anthropic", "Claude", "anthropic", "https://api.anthropic.com/v1"},
		{"gemini", "Gemini", "gemini", "https://generativelanguage.googleapis.com/v1beta"},
		{"deepseek", "DeepSeek", "deepseek", "https://api.deepseek.com/v1"},
		{"compatible", "兼容服务", "compatible", ""},
		{"video", "视频生成", "video", ""},
	}
	s := Settings{Assignments: map[string]string{}, DataScope: Scope{AllowText: true, AuthorizedProviderIDs: []string{}}, AnimationMS: 1100, ExecutionMode: "continuous", TrendSources: json.RawMessage("[]"), VerifiedCapabilities: json.RawMessage("{}")}
	for _, d := range definitions {
		s.Providers = append(s.Providers, Provider{ID: d[0], Name: d[1], Kind: d[2], BaseURL: d[3], TimeoutMS: 90000, Concurrency: 1, Enabled: true})
	}
	for _, task := range []string{"plan", "script", "translate", "transcribe", "trendSummary"} {
		s.Assignments[task] = "openai"
	}
	s.Assignments["video"] = "video"
	return s
}

type Store struct {
	mu    sync.RWMutex
	file  string
	value Settings
	write func(string, []byte) error
}

func Open(directory string) (*Store, error) {
	store := &Store{file: filepath.Join(directory, "settings.json"), value: Default(), write: atomicWrite}
	data, err := os.ReadFile(store.file)
	if errors.Is(err, os.ErrNotExist) {
		return store, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(data, &store.value); err != nil {
		return nil, fmt.Errorf("读取服务设置失败: %w", err)
	}
	return store, nil
}

func (s *Store) Snapshot() Settings {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return clone(s.value)
}

func clone(value Settings) Settings {
	data, _ := json.Marshal(value)
	var copy Settings
	_ = json.Unmarshal(data, &copy)
	return copy
}

var providerID = regexp.MustCompile(`^[a-z0-9_-]+$`)

func validate(s Settings) error {
	if len(s.Providers) > 20 || len(s.DataScope.AuthorizedProviderIDs) > 20 || len(s.DataScope.ProviderPermissions) > 20 {
		return errors.New("最多配置 20 个服务")
	}
	ids := map[string]bool{}
	kinds := map[string]bool{"openai": true, "anthropic": true, "gemini": true, "deepseek": true, "compatible": true, "video": true, "local": true}
	for _, p := range s.Providers {
		if !providerID.MatchString(p.ID) || ids[p.ID] || !kinds[p.Kind] || len(p.Name) > 100 || len(p.BaseURL) > 2000 || len(p.Model) > 200 || len(p.ImageModel) > 200 || p.TimeoutMS < 1000 || p.TimeoutMS > 300000 || p.Concurrency < 1 || p.Concurrency > 4 || (p.PricePerSecond != nil && *p.PricePerSecond < 0) {
			return errors.New("无效或重复的 AI 服务配置")
		}
		ids[p.ID] = true
	}
	for id := range s.DataScope.ProviderPermissions {
		if !ids[id] {
			return errors.New("授权包含未登记的 AI 服务")
		}
	}
	for _, task := range []string{"plan", "script", "translate", "transcribe", "trendSummary", "video"} {
		id, exists := s.Assignments[task]
		if !exists || len(id) > 30000 {
			return errors.New("缺少或无效的任务分配")
		}
	}
	if s.AnimationMS < 0 || s.AnimationMS > 3000 || (s.ExecutionMode != "continuous" && s.ExecutionMode != "step") || (s.BudgetLimit != nil && *s.BudgetLimit <= 0) {
		return errors.New("无效的执行设置或预算")
	}
	return nil
}

// Update serializes read/merge/write/publish. Disk failure leaves live grants unchanged.
func (s *Store) Update(data []byte) (Settings, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(data, &fields); err != nil {
		return Settings{}, errors.New("设置必须是 JSON 对象")
	}
	for _, field := range []string{"providers", "assignments", "dataScope", "budgetLimit", "animationMs", "executionMode"} {
		if _, exists := fields[field]; !exists {
			return Settings{}, fmt.Errorf("缺少设置字段 %s", field)
		}
	}
	var next Settings
	decoder := json.NewDecoder(bytes.NewReader(data))
	if err := decoder.Decode(&next); err != nil {
		return Settings{}, errors.New("服务设置或发送授权格式无效")
	}
	var extra any
	if decoder.Decode(&extra) != io.EOF {
		return Settings{}, errors.New("无效的 JSON 尾随内容")
	}
	var scopeFields map[string]json.RawMessage
	if err := json.Unmarshal(fields["dataScope"], &scopeFields); err != nil {
		return Settings{}, errors.New("发送授权格式无效")
	}
	for _, field := range []string{"allowText", "allowAudio", "allowFrames", "allowVideo", "authorizedProviderIds"} {
		if v, ok := scopeFields[field]; !ok || string(v) == "null" {
			return Settings{}, errors.New("发送授权字段不完整")
		}
	}
	if raw, exists := scopeFields["providerPermissions"]; exists && strings.TrimSpace(string(raw)) == "null" {
		return Settings{}, errors.New("细分授权必须是对象")
	}
	if err := validate(next); err != nil {
		return Settings{}, err
	}
	next.DataScope = merge(s.value.DataScope, next.DataScope, next.Providers)
	next.BudgetSpent = s.value.BudgetSpent
	next.TrendSources = s.value.TrendSources
	next.TrendRevision = s.value.TrendRevision
	next.TrendUpdatedAt = s.value.TrendUpdatedAt
	next.VerifiedCapabilities = s.value.VerifiedCapabilities
	encoded, err := json.MarshalIndent(next, "", "  ")
	if err != nil {
		return Settings{}, err
	}
	if err = s.write(s.file, encoded); err != nil {
		return Settings{}, fmt.Errorf("保存服务设置失败: %w", err)
	}
	s.value = next
	return clone(next), nil
}

func atomicWrite(file string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(file), 0700); err != nil {
		return err
	}
	temp, err := os.CreateTemp(filepath.Dir(file), ".settings-*.tmp")
	if err != nil {
		return err
	}
	name := temp.Name()
	defer os.Remove(name)
	if err = temp.Chmod(0600); err != nil {
		temp.Close()
		return err
	}
	if _, err = temp.Write(data); err != nil {
		temp.Close()
		return err
	}
	if err = temp.Sync(); err != nil {
		temp.Close()
		return err
	}
	if err = temp.Close(); err != nil {
		return err
	}
	return os.Rename(name, file)
}
