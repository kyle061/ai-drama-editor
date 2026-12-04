package editor

import (
	"bytes"
	"context"
	endian "encoding/binary"
	"math"
	"testing"
)

func TestMixedSignalRepairChangesOnlyRequestedRange(t *testing.T) {
	renderFixture(t) // Requires the repository FFmpeg toolchain.
	ctx := context.Background()
	args := []string{"-v", "error", "-f", "lavfi", "-i",
		"aevalsrc=if(between(t\\,1.5\\,3)\\,0.48\\,0.12)*sin(2*PI*440*t):s=8000:d=4.5"}
	decode := func(filter string) []byte {
		t.Helper()
		command := append([]string(nil), args...)
		if filter != "" {
			command = append(command, "-af", filter)
		}
		raw, err := run(ctx, "ffmpeg", append(command, "-c:a", "pcm_f32le", "-f", "f32le", "pipe:1")...)
		if err != nil {
			t.Fatal(err)
		}
		return raw
	}
	before := decode("")
	measured, err := scanAudioPCM(ctx, bytes.NewReader(before), 8000, 1)
	if err != nil {
		t.Fatal(err)
	}
	findings := mixBalanceFindings(measured, 4500)
	if len(findings) != 1 || *findings[0].StartMS != 1500 || *findings[0].EndMS != 3000 || *findings[0].GainDB != -12 {
		t.Fatalf("unexpected measurement: %+v", findings)
	}
	filter, err := MotionMixFilter([]MixGainRange{{Start: 1.5, End: 3, Decibels: -12}})
	if err != nil {
		t.Fatal(err)
	}
	after := decode(filter)
	at := func(samples []byte, frame int) float64 {
		return float64(math.Float32frombits(endian.LittleEndian.Uint32(samples[frame*4:])))
	}
	if len(before) != len(after) || !bytes.Equal(before[:12000*4], after[:12000*4]) ||
		!bytes.Equal(before[24001*4:], after[24001*4:]) {
		t.Fatal("audio outside the requested window was altered")
	}
	if math.Abs(at(after, 16004)/at(before, 16004)-math.Pow(10, -12.0/20)) > 0.0001 ||
		math.Abs(at(after, 12004)) < math.Abs(at(before, 12004))*.98 {
		t.Fatal("incorrect stop gain or fade at start")
	}
	rechecked, err := scanAudioPCM(ctx, bytes.NewReader(after), 8000, 1)
	if err != nil || len(mixBalanceFindings(rechecked, 4500)) != 0 {
		t.Fatal("remeasure after repair did not clear jump", err)
	}
}
