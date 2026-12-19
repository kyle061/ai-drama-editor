package edl

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"fmt"
	"github.com/santhosh-tekuri/jsonschema/v6"
	"io"
	"math"
	"sync"
)

//go:embed schema.json
var Schema []byte
var once sync.Once
var compiled *jsonschema.Schema
var compileErr error

// Deserialize validates both the shared schema and semantic references.
func Deserialize(data []byte) (Edl, error) { return Validate(data) }

// Serialize never emits a structurally or semantically invalid document.
func Serialize(doc Edl) ([]byte, error) {
	data, err := json.Marshal(doc)
	if err != nil {
		return nil, err
	}
	if _, err = Validate(data); err != nil {
		return nil, err
	}
	return data, nil
}

func Validate(data []byte) (Edl, error) {
	once.Do(func() {
		var document any
		if compileErr = json.Unmarshal(Schema, &document); compileErr != nil {
			return
		}
		c := jsonschema.NewCompiler()
		compileErr = c.AddResource("edl.json", document)
		if compileErr == nil {
			compiled, compileErr = c.Compile("edl.json")
		}
	})
	var out Edl
	if compileErr != nil {
		return out, compileErr
	}
	var value any
	decoder := json.NewDecoder(bytes.NewReader(data))
	if err := decoder.Decode(&value); err != nil {
		return out, err
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		return out, fmt.Errorf("trailing JSON data: %v", err)
	}
	if err := compiled.Validate(value); err != nil {
		return out, err
	}
	normalized, err := json.Marshal(value)
	if err != nil {
		return out, err
	}
	if err = json.Unmarshal(normalized, &out); err != nil {
		return out, err
	}
	ids := map[string]bool{}
	unique := func(id string) error {
		if ids[id] {
			return fmt.Errorf("duplicate id: %s", id)
		}
		ids[id] = true
		return nil
	}
	if err = unique(out.Project.Id); err != nil {
		return out, err
	}
	assets := map[string]EdlAsset{}
	for _, a := range out.Assets {
		if err = unique(a.Id); err != nil {
			return out, err
		}
		if a.Uri != "asset://"+a.Id {
			return out, fmt.Errorf("asset uri mismatch")
		}
		assets[a.Id] = a
	}
	clips := map[string]EdlClip{}
	const max = int64(9007199254740991)
	for _, t := range out.Tracks {
		if err = unique(t.Id); err != nil {
			return out, err
		}
		for _, c := range t.Clips {
			if err = unique(c.Id); err != nil {
				return out, err
			}
			a, ok := assets[c.AssetId]
			if !ok {
				return out, fmt.Errorf("missing asset")
			}
			if c.SourceStart > max-c.SourceDuration || c.TimelineStart > max-c.TimelineDuration {
				return out, fmt.Errorf("unsafe time range")
			}
			if c.SourceStart+c.SourceDuration > a.DurationTicks && a.Type != "image" {
				return out, fmt.Errorf("source range")
			}
			if (t.Type == "audio" && a.Type != "audio" && !a.HasAudio) || (t.Type == "video" && a.Type != "video" && a.Type != "image") {
				return out, fmt.Errorf("track asset type")
			}
			if c.Box != nil && (t.Type != "video" || c.Box.X+c.Box.W > float64(out.Project.Resolution.Width) || c.Box.Y+c.Box.H > float64(out.Project.Resolution.Height)) {
				return out, fmt.Errorf("box range")
			}
			expectedTimeline := int64(math.Max(1, math.Round((float64(c.SourceDuration)/35280)/c.Speed)*35280))
			if math.Abs(float64(c.TimelineDuration-expectedTimeline)) > 35280 {
				return out, fmt.Errorf("speed mapping")
			}
			if c.ImportedAudioAssetId != nil {
				if a, ok := assets[*c.ImportedAudioAssetId]; !ok || !a.HasAudio {
					return out, fmt.Errorf("missing imported audio")
				}
			}
			if c.AudioStatus == "imported" && c.ImportedAudioAssetId == nil {
				return out, fmt.Errorf("missing audio binding")
			}
			if c.TransitionIn != nil && c.TransitionIn.DurationTicks > c.TimelineDuration {
				return out, fmt.Errorf("transition range")
			}
			if c.TransitionOut != nil && c.TransitionOut.DurationTicks > c.TimelineDuration {
				return out, fmt.Errorf("transition out range")
			}
			fadeIn, fadeOut := int64(0), int64(0)
			if c.AudioFadeInTicks != nil {
				fadeIn = *c.AudioFadeInTicks
			}
			if c.AudioFadeOutTicks != nil {
				fadeOut = *c.AudioFadeOutTicks
			}
			if fadeIn+fadeOut > c.TimelineDuration {
				return out, fmt.Errorf("audio fade range")
			}
			for _, other := range t.Clips {
				if c.Id != other.Id && c.TimelineStart < other.TimelineStart+other.TimelineDuration && other.TimelineStart < c.TimelineStart+c.TimelineDuration {
					return out, fmt.Errorf("overlap")
				}
			}
			clips[c.Id] = c
		}
	}
	for _, cue := range out.Subtitles {
		if err = unique(cue.Id); err != nil {
			return out, err
		}
		if cue.ClipId != nil {
			c, ok := clips[*cue.ClipId]
			if !ok || cue.AbsoluteStart != nil || cue.OffsetTicks > max-cue.DurationTicks || cue.OffsetTicks+cue.DurationTicks > c.TimelineDuration {
				return out, fmt.Errorf("subtitle binding")
			}
		} else if cue.AbsoluteStart == nil || *cue.AbsoluteStart > max-cue.DurationTicks {
			return out, fmt.Errorf("subtitle range")
		}
	}
	return out, nil
}
