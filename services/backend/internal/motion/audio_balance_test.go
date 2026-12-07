package motion

import (
	"math"
	"testing"

	"auto-studio/backend/internal/editor"
)

func TestAudioBalanceUsesRoleTargetsAndPeakHeadroom(t *testing.T) {
	quiet, peak := -24.0, -12.0
	voice := AudioBalanceTrack{TrackPeakInput: TrackPeakInput{ID: "voice", Volume: 0.5}, Role: "voice"}
	levels := editor.MotionTrackLevels{IntegratedLUFS: &quiet, TruePeakDBTP: &peak}
	voiceResult := balanceAudioTrack(voice, levels)
	if voiceResult.Limited || math.Abs(voiceResult.NextVolume-1.0) > .004 || *voiceResult.TargetLUFS != -18 {
		t.Fatalf("unexpected voice correction: %+v", voiceResult)
	}
	peak = -4
	limited := balanceAudioTrack(voice, levels)
	if !limited.Limited || math.Abs(limited.NextVolume-0.561) > .001 {
		t.Fatalf("voice correction would exceed the peak ceiling: %+v", limited)
	}
	music := AudioBalanceTrack{TrackPeakInput: TrackPeakInput{ID: "bgm", Volume: 1}, Role: "bgm"}
	if result := balanceAudioTrack(music, levels); result.NextVolume >= .51 || *result.TargetLUFS != -30 {
		t.Fatalf("unexpected music correction: %+v", result)
	}
	if result := balanceAudioTrack(voice, editor.MotionTrackLevels{}); result.State != "silent" || result.NextVolume != voice.Volume {
		t.Fatalf("silent track was boosted: %+v", result)
	}
}
