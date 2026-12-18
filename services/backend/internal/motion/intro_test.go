package motion

import (
	"bytes"
	"encoding/json"
	"math"
	"strings"
	"testing"
)

func TestPrependIntroMovesAllTracksAndKeepsSourceTiming(t *testing.T) {
	raw := json.RawMessage(`{
		"title":"星港记录", "fps":24, "durationSec":4,
		"motionTrack":[{"id":"stamp","start":0,"end":1,"sfx":{"offsetMs":-40},"wordAnchor":{"cueId":"cue","phrase":"星港"}}],
		"mediaTrack":[{"id":"camera","start":0,"end":4,"sourceStart":0.5}],
		"audioTracks":[{"linkedMediaId":"camera","start":0,"end":4,"sourceStart":0.5,"fadeOutSec":0.3}],
		"subtitleTrack":[{"id":"cue","start":0.25,"end":1,"text":"星港记录","words":[{"text":"星港","start":0.25,"end":0.5}]}],
		"canvasOverlays":[{"start":0.75,"end":2,"animationInSec":0.5,"animationDurationSec":3}],
		"beatGrid":{"audioId":"score","beats":[0.5,1.5,2.5]},
		"ignoredQcGapIds":["qc_gap_3_4"], "futureField":{"enabled":true}
	}`)
	result, err := PrependIntro(raw, 2)
	if err != nil {
		t.Fatal(err)
	}
	var doc map[string]any
	if err := json.Unmarshal(result.Timeline, &doc); err != nil {
		t.Fatal(err)
	}
	track := func(key string, index int) map[string]any {
		t.Helper()
		return doc[key].([]any)[index].(map[string]any)
	}
	check := func(kind string, row map[string]any, fields map[string]any) {
		t.Helper()
		for name, expected := range fields {
			if got := row[name]; got != expected {
				t.Errorf("%s %s: got %#v, want %#v", kind, name, got, expected)
			}
		}
	}
	if result.DurationSec != 2 || !strings.HasPrefix(result.ClipID, "intro_") {
		t.Fatal(result.DurationSec, result.ClipID)
	}
	check("duration", doc, map[string]any{"durationSec": 6.0})
	clip := track("motionTrack", 0)
	check("new clip", clip, map[string]any{"id": result.ClipID, "start": 0.0, "end": 2.0, "component": "TitleHook"})
	check("title", clip["props"].(map[string]any), map[string]any{"title": "星港记录", "badge": "", "subtitle": "", "techLines": true})
	oldClip := track("motionTrack", 1)
	check("old clip", oldClip, map[string]any{"id": "stamp", "start": 2.0, "end": 3.0})
	check("anchor", oldClip["wordAnchor"].(map[string]any), map[string]any{"cueId": "cue", "phrase": "星港"})
	check("sound effect", oldClip["sfx"].(map[string]any), map[string]any{"offsetMs": 0.0})
	check("picture", track("mediaTrack", 0), map[string]any{"start": 2.0, "end": 6.0, "sourceStart": 0.5})
	check("audio", track("audioTracks", 0), map[string]any{"start": 2.0, "end": 6.0, "sourceStart": 0.5, "linkedMediaId": "camera", "fadeOutSec": 0.3})
	cue := track("subtitleTrack", 0)
	check("cue", cue, map[string]any{"start": 2.25, "end": 3.0, "text": "星港记录"})
	check("word", cue["words"].([]any)[0].(map[string]any), map[string]any{"start": 2.25, "end": 2.5, "text": "星港"})
	check("overlay", track("canvasOverlays", 0), map[string]any{"start": 2.75, "end": 4.0, "animationInSec": 0.5, "animationDurationSec": 3.0})
	check("existing field", doc["futureField"].(map[string]any), map[string]any{"enabled": true})
	beats, _ := json.Marshal(doc["beatGrid"].(map[string]any)["beats"])
	if string(beats) != "[2.5,3.5,4.5]" || doc["ignoredQcGapIds"].([]any)[0] != "qc_gap_5_6" {
		t.Fatal(doc["beatGrid"], doc["ignoredQcGapIds"])
	}
}

func TestPrependIntroRespectsLocksAndFrameAlignsAnEmptyProject(t *testing.T) {
	raw := json.RawMessage(`{"title":"星港","fps":29,"durationSec":12}`)
	empty, err := PrependIntro(raw, 1.1)
	if err != nil {
		t.Fatal(err)
	}
	var parsed struct {
		DurationSec float64                 `json:"durationSec"`
		MotionTrack []struct{ End float64 } `json:"motionTrack"`
	}
	if err := json.Unmarshal(empty.Timeline, &parsed); err != nil {
		t.Fatal(err)
	}
	if math.Abs(empty.DurationSec*29-32) > 1e-9 || parsed.DurationSec != empty.DurationSec ||
		len(parsed.MotionTrack) != 1 || parsed.MotionTrack[0].End != empty.DurationSec {
		t.Fatal(string(empty.Timeline))
	}

	for _, extra := range []string{
		`"lockedTracks":{"motion":true}`,
		`"lockedTracks":{"audio":true},"audioTracks":[{"start":0,"end":1}]`,
		`"lockedTracks":{"overlay":true},"canvasOverlays":[{"start":0,"end":1}]`,
		`"hideMotionLayer":true`,
	} {
		result, err := PrependIntro(json.RawMessage(`{"title":"星港","fps":29,"durationSec":12,`+extra+`}`), 2)
		if err == nil || len(result.Timeline) != 0 {
			t.Fatalf("accepted blocked edit: %s", extra)
		}
	}
	for _, seconds := range []float64{0, 10.1, math.Inf(1)} {
		_, err := PrependIntro(raw, seconds)
		if err == nil {
			t.Fatalf("accepted duration %v", seconds)
		}
	}
	// Keep a non-BMP character whole if a long project name spills over the title limit.
	name := strings.Repeat("星", 59) + "🚀"
	long, err := PrependIntro(json.RawMessage(`{"title":"`+name+`","fps":24,"durationSec":1}`), 1)
	if err != nil || bytes.Contains(long.Timeline, []byte("\xef\xbf\xbd")) {
		t.Fatal(err, string(long.Timeline))
	}
}
