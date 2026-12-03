package editor

import (
	"context"
	"errors"
	"strings"
)

// InspectVoice measures real generated audio and fully decodes it before publication.
func InspectVoice(ctx context.Context, file string) (float64, error) {
	asset, err := probe(ctx, file, "voice.wav")
	if err != nil {
		return 0, err
	}
	if asset.Kind != "audio" || !asset.HasAudio || !strings.HasPrefix(asset.AudioCodec, "pcm_") || asset.DurationMS < 100 || asset.DurationMS > 300000 {
		return 0, errors.New("配音必须为0.1～300秒可解码的PCM WAV音频")
	}
	if _, err = run(ctx, "ffmpeg", "-v", "error", "-xerror", "-i", file, "-map", "0:a:0", "-f", "null", "-"); err != nil {
		return 0, errors.New("配音音频完整解码失败")
	}
	return asset.DurationMS, nil
}
