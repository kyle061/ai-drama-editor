package editor

import (
	"context"
	endian "encoding/binary"
	"math"
	"testing"
)

func TestClipGainFilterUsesTrimmedSourceTime(t *testing.T) {
	renderFixture(t)
	input := ClipGainInput{SourceStart: 0.5, GainPoints: []ClipGainPoint{
		{0, 1}, {1, 1}, {2, 0}, {3, 0}, {4, 1},
	}}
	filter, err := ClipGainFilter(input)
	if err != nil {
		t.Fatal(err)
	}
	const sampleRate = 8000
	raw, err := run(context.Background(), "ffmpeg", "-v", "error", "-f", "lavfi", "-i", "aevalsrc=0.5:s=8000:d=5",
		"-filter_complex", "[0:a]atrim=start=0.5:duration=4,asetpts=PTS-STARTPTS,"+filter+
			",adelay=delays=0:all=1,aresample=8000,apad=whole_dur=4[aout]",
		"-map", "[aout]", "-acodec", "pcm_f32le", "-f", "f32le", "pipe:1")
	if err != nil || len(raw) != 4*sampleRate*4 {
		t.Fatalf("decode shaped audio: %d bytes, %v", len(raw), err)
	}
	for _, check := range []struct{ time, gain float64 }{
		{0, 1}, {.5, 1}, {1, .5}, {1.5, 0}, {2.3, 0}, {3, .5}, {3.9, 1},
	} {
		sample := int(check.time*sampleRate) * 4
		level := float64(math.Float32frombits(endian.LittleEndian.Uint32(raw[sample:])))
		if math.Abs(level*2-check.gain) > 0.0002 {
			t.Errorf("time %.3f: got %.4f gain, want %.4f", check.time, level*2, check.gain)
		}
	}
	input.GainPoints[1].SourceTime = 0
	if _, err := ClipGainFilter(input); err == nil {
		t.Fatal("accepted two points at the same time")
	}
}

func TestRetimeClipGainPreservesTrimBoundaries(t *testing.T) {
	input := ClipGainInput{SourceStart: .5, GainPoints: []ClipGainPoint{
		{0, 1}, {1, 0}, {3, 1},
	}}
	remapped, err := RetimeClipGain(input, 1.5, .5)
	if err != nil || len(remapped) != 3 {
		t.Fatalf("remap audio envelope: %+v, %v", remapped, err)
	}
	for i, expected := range []ClipGainPoint{{0, .5}, {.25, 0}, {.75, .5}} {
		if remapped[i] != expected {
			t.Errorf("point %d: got %+v, want %+v", i, remapped[i], expected)
		}
	}
}
