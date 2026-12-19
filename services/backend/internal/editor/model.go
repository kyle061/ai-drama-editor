// Package editor is the native backend migration of the existing Project and
// atomic operation protocol. It owns the same project.json, never a second EDL.
package editor

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"time"
)

type Asset struct {
	ID             string          `json:"id"`
	Kind           string          `json:"kind"`
	Path           string          `json:"path"`
	Origin         string          `json:"origin"`
	Name           string          `json:"name"`
	DurationMS     float64         `json:"durationMs"`
	Width          int             `json:"width,omitempty"`
	Height         int             `json:"height,omitempty"`
	FPS            float64         `json:"fps,omitempty"`
	VideoCodec     string          `json:"videoCodec,omitempty"`
	AudioCodec     string          `json:"audioCodec,omitempty"`
	HasAudio       bool            `json:"hasAudio"`
	Status         string          `json:"status"`
	StatusReason   string          `json:"statusReason,omitempty"`
	Language       string          `json:"language,omitempty"`
	AnalysisStatus string          `json:"analysisStatus"`
	Bitrate        int64           `json:"bitrate,omitempty"`
	SampleRate     int             `json:"sampleRate,omitempty"`
	MediaCreatedAt string          `json:"mediaCreatedAt,omitempty"`
	ContentSHA256  string          `json:"contentSha256,omitempty"`
	Fingerprint    json.RawMessage `json:"fingerprint,omitempty"`
	ShotID         string          `json:"shotId,omitempty"`
	HeldReason     string          `json:"heldReason,omitempty"`
}
type Transition struct {
	Type       string  `json:"type"`
	DurationMS float64 `json:"durationMs"`
}
type ClipFilter struct {
	Preset     string   `json:"preset"`
	Brightness *float64 `json:"brightness,omitempty"`
	Contrast   *float64 `json:"contrast,omitempty"`
	Saturation *float64 `json:"saturation,omitempty"`
}
type VideoBox struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	W float64 `json:"w"`
	H float64 `json:"h"`
}

type Clip struct {
	ID                   string      `json:"id"`
	AssetID              string      `json:"assetId"`
	Track                string      `json:"track"`
	VideoLayer           int         `json:"videoLayer,omitempty"`
	AudioLayer           int         `json:"audioLayer,omitempty"`
	Box                  *VideoBox   `json:"box,omitempty"`
	TimelineInMS         float64     `json:"timelineInMs"`
	SourceInMS           float64     `json:"sourceInMs"`
	SourceOutMS          float64     `json:"sourceOutMs"`
	Speed                float64     `json:"speed,omitempty"`
	Locked               bool        `json:"locked"`
	MustKeep             bool        `json:"mustKeep"`
	Volume               float64     `json:"volume"`
	AudioFadeInMS        float64     `json:"audioFadeInMs,omitempty"`
	AudioFadeOutMS       float64     `json:"audioFadeOutMs,omitempty"`
	TransitionIn         *Transition `json:"transitionIn,omitempty"`
	TransitionOut        *Transition `json:"transitionOut,omitempty"`
	Filter               *ClipFilter `json:"filter,omitempty"`
	CropX                float64     `json:"cropX"`
	CropY                float64     `json:"cropY"`
	ShotID               string      `json:"shotId,omitempty"`
	AudioStatus          string      `json:"audioStatus"`
	ImportedAudioAssetID string      `json:"importedAudioAssetId,omitempty"`
}

func (c Clip) SpeedValue() float64 {
	if c.Speed > 0 && !math.IsNaN(c.Speed) && !math.IsInf(c.Speed, 0) {
		return c.Speed
	}
	return 1
}
func (c Clip) Duration() float64 {
	raw := math.Max(0, c.SourceOutMS-c.SourceInMS)
	if c.SpeedValue() == 1 {
		return raw
	}
	return math.Max(1, math.Round(raw/c.SpeedValue()))
}

func (c Clip) layer() int {
	if c.Track == "audio" {
		return c.AudioLayer
	}
	return c.VideoLayer
}

type Cue struct {
	ID          string          `json:"id"`
	GroupID     string          `json:"groupId"`
	Language    string          `json:"language"`
	Role        string          `json:"role"`
	Text        string          `json:"text"`
	ClipID      string          `json:"clipId,omitempty"`
	OffsetMS    float64         `json:"offsetInClipMs"`
	DurationMS  float64         `json:"durationMs"`
	AbsoluteMS  *float64        `json:"absoluteInMs,omitempty"`
	ManualProof bool            `json:"manualProof"`
	Stale       bool            `json:"stale"`
	Uncertain   bool            `json:"uncertain"`
	Origin      string          `json:"origin"`
	Quality     string          `json:"quality"`
	Style       json.RawMessage `json:"style,omitempty"`
}
type Job struct {
	ID            string               `json:"id"`
	Kind          string               `json:"kind"`
	State         string               `json:"state"`
	Phase         string               `json:"phase"`
	Progress      *float64             `json:"progress"`
	Error         string               `json:"error,omitempty"`
	OutputPath    string               `json:"outputPath,omitempty"`
	ArticleExport *ArticleExportSource `json:"articleExport,omitempty"`
	Quality       *QualityReport       `json:"quality,omitempty"`
	QualityError  string               `json:"qualityError,omitempty"`
	CreatedAt     string               `json:"createdAt"`
	UpdatedAt     string               `json:"updatedAt"`
}
type State struct {
	Clips []Clip `json:"clips"`
	Cues  []Cue  `json:"cues"`
}
type AtomicRecord struct {
	ID           string          `json:"operationId"`
	Type         string          `json:"operationType"`
	ProjectID    string          `json:"projectId"`
	BaseRevision int64           `json:"baseRevision"`
	TargetID     string          `json:"targetId"`
	Parameters   json.RawMessage `json:"parameters"`
	Before       State           `json:"before"`
	After        State           `json:"after"`
}
type History struct {
	ID         string          `json:"id"`
	At         string          `json:"at"`
	Label      string          `json:"label"`
	Impact     string          `json:"impact"`
	Operations []AtomicRecord  `json:"operations,omitempty"`
	RoughCut   *RoughCutReview `json:"roughCut,omitempty"`
}
type Project struct {
	FormatVersion   int                        `json:"formatVersion"`
	ID              string                     `json:"id"`
	Name            string                     `json:"name"`
	Mode            string                     `json:"mode"`
	Aspect          string                     `json:"aspect"`
	FPS             float64                    `json:"fps"`
	Directory       string                     `json:"directory"`
	CreatedAt       string                     `json:"createdAt"`
	UpdatedAt       string                     `json:"updatedAt"`
	SaveState       string                     `json:"saveState"`
	SourceLanguage  string                     `json:"sourceLanguage"`
	TargetLanguages []string                   `json:"targetLanguages"`
	Assets          []Asset                    `json:"assets"`
	Clips           []Clip                     `json:"clips"`
	Cues            []Cue                      `json:"cues"`
	Revision        int64                      `json:"mutationGeneration"`
	Jobs            []Job                      `json:"jobs"`
	History         []History                  `json:"history"`
	Undo            []json.RawMessage          `json:"undoStack"`
	Redo            []json.RawMessage          `json:"redoStack"`
	Extra           map[string]json.RawMessage `json:"-"`
}

// Preserve all existing script/AI/character/plan metadata during migration.
func (p *Project) UnmarshalJSON(data []byte) error {
	type plain Project
	var value plain
	if err := json.Unmarshal(data, &value); err != nil {
		return err
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(data, &fields); err != nil {
		return err
	}
	*p = Project(value)
	p.Extra = fields
	return nil
}
func (p Project) MarshalJSON() ([]byte, error) {
	type plain Project
	data, err := json.Marshal(plain(p))
	if err != nil {
		return nil, err
	}
	fields := map[string]json.RawMessage{}
	for k, v := range p.Extra {
		fields[k] = v
	}
	var known map[string]json.RawMessage
	if err = json.Unmarshal(data, &known); err != nil {
		return nil, err
	}
	for k, v := range known {
		fields[k] = v
	}
	return json.Marshal(fields)
}
func clone(p Project) (Project, error) {
	data, err := json.Marshal(p)
	if err != nil {
		return Project{}, err
	}
	var copy Project
	err = json.Unmarshal(data, &copy)
	return copy, err
}
func id(prefix string) string {
	var data [10]byte
	if _, err := rand.Read(data[:]); err != nil {
		panic("system random unavailable")
	}
	return prefix + "_" + hex.EncodeToString(data[:])
}
func now() string { return time.Now().UTC().Format(time.RFC3339Nano) }
func duration(p Project) float64 {
	end := 0.0
	for _, c := range p.Clips {
		if v := c.TimelineInMS + c.Duration(); v > end {
			end = v
		}
	}
	return end
}
func snapshot(p Project) (json.RawMessage, error) {
	data, err := json.Marshal(p)
	if err != nil {
		return nil, err
	}
	var all map[string]json.RawMessage
	if err = json.Unmarshal(data, &all); err != nil {
		return nil, err
	}
	content := map[string]json.RawMessage{}
	for _, key := range []string{"assets", "clips", "cues", "shots", "characters", "scenes", "script", "plans", "activePlanId", "execution", "generationTasks", "glossary", "trendSnapshots", "deliverables", "mutationGeneration"} {
		if v, ok := all[key]; ok {
			content[key] = v
		}
	}
	profile := map[string]json.RawMessage{}
	for _, key := range []string{"name", "mode", "aspect", "fps", "style", "sourceLanguage", "targetLanguages"} {
		if v, ok := all[key]; ok {
			profile[key] = v
		}
	}
	content["profile"], err = json.Marshal(profile)
	if err != nil {
		return nil, err
	}
	return json.Marshal(content)
}
func restore(p Project, data json.RawMessage) (Project, error) {
	base, err := json.Marshal(p)
	if err != nil {
		return Project{}, err
	}
	var fields, content map[string]json.RawMessage
	if err = json.Unmarshal(base, &fields); err != nil {
		return Project{}, err
	}
	if err = json.Unmarshal(data, &content); err != nil {
		return Project{}, err
	}
	for _, key := range []string{"assets", "clips", "cues"} {
		var values []json.RawMessage
		if err = json.Unmarshal(content[key], &values); err != nil || values == nil {
			return Project{}, fmt.Errorf("损坏的历史快照: %s", key)
		}
	}
	// Content snapshots cannot replace identity, paths, jobs or revision. Missing
	// optional content must be removed (older snapshots may have no script).
	for _, key := range []string{"assets", "clips", "cues", "shots", "characters", "scenes", "script", "plans", "activePlanId", "execution", "generationTasks", "glossary", "trendSnapshots", "deliverables"} {
		if value, ok := content[key]; ok {
			fields[key] = value
		} else if key == "script" || key == "activePlanId" {
			delete(fields, key)
		}
	}
	if profile, ok := content["profile"]; ok {
		var values map[string]json.RawMessage
		if err = json.Unmarshal(profile, &values); err != nil {
			return Project{}, err
		}
		for _, key := range []string{"name", "mode", "aspect", "fps", "style", "sourceLanguage", "targetLanguages"} {
			if value, ok := values[key]; ok {
				fields[key] = value
			}
		}
	}
	encoded, err := json.Marshal(fields)
	if err != nil {
		return Project{}, err
	}
	var next Project
	err = json.Unmarshal(encoded, &next)
	return next, err
}
func checkProfile(name, aspect string) error {
	if len(name) == 0 || len([]rune(name)) > 100 {
		return fmt.Errorf("项目名称需为 1～100 个字符")
	}
	if aspect != "9:16" && aspect != "16:9" && aspect != "1:1" {
		return fmt.Errorf("不支持的画幅")
	}
	return nil
}
