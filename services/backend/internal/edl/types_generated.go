// Code generated from edl.schema.json; DO NOT EDIT.
package edl

type EdlBox struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	W float64 `json:"w"`
	H float64 `json:"h"`
}
type EdlFrameRate struct {
	Numerator   int64 `json:"numerator"`
	Denominator int64 `json:"denominator"`
}
type EdlResolution struct {
	Width  int64 `json:"width"`
	Height int64 `json:"height"`
}
type EdlTimebase struct {
	TicksPerSecond int64 `json:"ticksPerSecond"`
}
type EdlProject struct {
	Id         string        `json:"id"`
	Name       string        `json:"name"`
	Revision   int64         `json:"revision"`
	FrameRate  EdlFrameRate  `json:"frameRate"`
	Resolution EdlResolution `json:"resolution"`
	Timebase   EdlTimebase   `json:"timebase"`
}
type EdlAsset struct {
	Id            string `json:"id"`
	Type          string `json:"type"`
	Uri           string `json:"uri"`
	Name          string `json:"name"`
	DurationTicks int64  `json:"durationTicks"`
	HasAudio      bool   `json:"hasAudio"`
	Status        string `json:"status"`
}
type EdlTransition struct {
	Type          string `json:"type"`
	DurationTicks int64  `json:"durationTicks"`
}
type EdlTransitionOut struct {
	Type          string `json:"type"`
	DurationTicks int64  `json:"durationTicks"`
}
type EdlClipFilter struct {
	Preset     string   `json:"preset"`
	Brightness *float64 `json:"brightness,omitempty"`
	Contrast   *float64 `json:"contrast,omitempty"`
	Saturation *float64 `json:"saturation,omitempty"`
}
type EdlClip struct {
	Id                   string            `json:"id"`
	AssetId              string            `json:"assetId"`
	TimelineStart        int64             `json:"timelineStart"`
	TimelineDuration     int64             `json:"timelineDuration"`
	SourceStart          int64             `json:"sourceStart"`
	SourceDuration       int64             `json:"sourceDuration"`
	Speed                float64           `json:"speed"`
	Volume               float64           `json:"volume"`
	AudioFadeInTicks     *int64            `json:"audioFadeInTicks,omitempty"`
	AudioFadeOutTicks    *int64            `json:"audioFadeOutTicks,omitempty"`
	CropX                float64           `json:"cropX"`
	CropY                float64           `json:"cropY"`
	Locked               bool              `json:"locked"`
	MustKeep             bool              `json:"mustKeep"`
	AudioStatus          string            `json:"audioStatus"`
	ImportedAudioAssetId *string           `json:"importedAudioAssetId,omitempty"`
	TransitionIn         *EdlTransition    `json:"transitionIn,omitempty"`
	TransitionOut        *EdlTransitionOut `json:"transitionOut,omitempty"`
	Filter               *EdlClipFilter    `json:"filter,omitempty"`
	ShotId               *string           `json:"shotId,omitempty"`
	Box                  *EdlBox           `json:"box,omitempty"`
}
type EdlTrack struct {
	Id     string    `json:"id"`
	Type   string    `json:"type"`
	Name   string    `json:"name"`
	Order  int64     `json:"order"`
	Muted  bool      `json:"muted"`
	Locked bool      `json:"locked"`
	Clips  []EdlClip `json:"clips"`
}
type EdlTechFlow struct {
	Nodes       []string `json:"nodes"`
	FirstStep   int64    `json:"firstStep"`
	AccentColor string   `json:"accentColor"`
	StrokeWidth float64  `json:"strokeWidth"`
	Speed       float64  `json:"speed"`
}
type EdlCueStyle struct {
	FontFamily string       `json:"fontFamily"`
	FontSize   float64      `json:"fontSize"`
	Color      string       `json:"color"`
	Background string       `json:"background"`
	Position   string       `json:"position"`
	MaxLines   int64        `json:"maxLines"`
	Animation  *string      `json:"animation,omitempty"`
	TechFlow   *EdlTechFlow `json:"techFlow,omitempty"`
}
type EdlSubtitle struct {
	Id            string       `json:"id"`
	GroupId       string       `json:"groupId"`
	ClipId        *string      `json:"clipId,omitempty"`
	OffsetTicks   int64        `json:"offsetTicks"`
	AbsoluteStart *int64       `json:"absoluteStart,omitempty"`
	DurationTicks int64        `json:"durationTicks"`
	Language      string       `json:"language"`
	Role          string       `json:"role"`
	Text          string       `json:"text"`
	ManualProof   bool         `json:"manualProof"`
	Stale         bool         `json:"stale"`
	Uncertain     bool         `json:"uncertain"`
	Origin        string       `json:"origin"`
	Quality       string       `json:"quality"`
	Style         *EdlCueStyle `json:"style,omitempty"`
}
type EdlRender struct {
	SubtitleMode *string `json:"subtitleMode,omitempty"`
	Format       string  `json:"format"`
	VideoCodec   string  `json:"videoCodec"`
	AudioCodec   string  `json:"audioCodec"`
}
type EdlSetSpeedCommand struct {
	Type         string  `json:"type"`
	ClipId       string  `json:"clipId"`
	Speed        float64 `json:"speed"`
	OverrideLock *bool   `json:"overrideLock,omitempty"`
}
type EdlSetFilterCommand struct {
	Type         string        `json:"type"`
	ClipId       string        `json:"clipId"`
	Filter       EdlClipFilter `json:"filter"`
	OverrideLock *bool         `json:"overrideLock,omitempty"`
}
type EdlCloseGapsCommand struct {
	Type         string `json:"type"`
	Track        string `json:"track"`
	OverrideLock *bool  `json:"overrideLock,omitempty"`
}
type EdlReplaceTrackClipsCommand struct {
	Type         string    `json:"type"`
	Track        string    `json:"track"`
	Clips        []EdlClip `json:"clips"`
	OverrideLock *bool     `json:"overrideLock,omitempty"`
}
type EdlSetTransitionOutCommand struct {
	Type         string           `json:"type"`
	ClipId       string           `json:"clipId"`
	Transition   EdlTransitionOut `json:"transition"`
	OverrideLock *bool            `json:"overrideLock,omitempty"`
}
type Edl struct {
	SchemaVersion string        `json:"schemaVersion"`
	Project       EdlProject    `json:"project"`
	Assets        []EdlAsset    `json:"assets"`
	Tracks        []EdlTrack    `json:"tracks"`
	Subtitles     []EdlSubtitle `json:"subtitles"`
	Render        EdlRender     `json:"render"`
}
