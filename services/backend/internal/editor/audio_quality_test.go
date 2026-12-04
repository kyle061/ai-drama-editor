package editor

import (
	"bytes"
	"context"
	endian "encoding/binary"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func pcmFixture(values []float32) []byte {
	data := make([]byte, len(values)*4)
	for i, v := range values {
		endian.LittleEndian.PutUint32(data[i*4:], math.Float32bits(v))
	}
	return data
}

func TestAudioSamplesKeepChannelsAndClippingRanges(t *testing.T) {
	// Only the right channel is clipped; downmixing would hide this evidence.
	values := make([]float32, 48000*2)
	for i := 0; i < 48000; i++ {
		values[i*2] = 0.1
		values[i*2+1] = 0.25
	}
	for i := 12000; i < 16800; i++ {
		values[i*2+1] = 1
	}
	result, err := scanAudioPCM(context.Background(), bytes.NewReader(pcmFixture(values)), 48000, 2)
	if err != nil {
		t.Fatal(err)
	}
	if result.Silent || result.Samples != 96000 || result.NearFullScaleSamples != 4800 || result.DurationMS != 1000 || result.PeakDBFS == nil || *result.PeakDBFS != 0 {
		t.Fatal("incorrect actual samples", result)
	}
	if len(result.ranges) != 1 || result.ranges[0].start != 250 || result.ranges[0].end != 350 {
		t.Fatal("incorrect channel/time evidence", result.ranges)
	}
	wantRMS := 20 * math.Log10(math.Sqrt((48000*0.01+43200*0.0625+4800)/96000))
	if result.RMSDBFS == nil || math.Abs(*result.RMSDBFS-wantRMS) > 0.01 {
		t.Fatal("incorrect RMS", result.RMSDBFS, wantRMS)
	}
}

func TestAudioSilencePartialFramesAndCancellation(t *testing.T) {
	result, err := scanAudioPCM(context.Background(), bytes.NewReader(make([]byte, 8000*4)), 8000, 1)
	if err != nil || !result.Silent || result.PeakDBFS != nil || result.RMSDBFS != nil || len(result.ranges) != 0 {
		t.Fatal("silence not represented honestly", result, err)
	}
	for _, data := range [][]byte{nil, {0, 1}, pcmFixture([]float32{float32(math.NaN())}), pcmFixture([]float32{float32(math.Inf(1))})} {
		if _, err = scanAudioPCM(context.Background(), bytes.NewReader(data), 8000, 1); err == nil {
			t.Fatal("invalid audio accepted")
		}
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err = scanAudioPCM(ctx, bytes.NewReader(make([]byte, 32000)), 8000, 1); err == nil {
		t.Fatal("cancellation ignored")
	}
	if _, err = scanAudioPCM(context.Background(), bytes.NewReader(make([]byte, 32000)), 0, 1); err == nil {
		t.Fatal("invalid metadata accepted")
	}
}

func TestAudioOpeningMeasuresFirstSignalOnEitherChannel(t *testing.T) {
	values := make([]float32, 8000*4)
	for i := 8000; i < 16000; i++ {
		values[2*i+1] = 0.1
	}
	result, err := scanAudioPCM(context.Background(), bytes.NewReader(pcmFixture(values)), 8000, 2)
	if err != nil || result.firstSignalMS == nil || *result.firstSignalMS != 1000 {
		t.Fatal("incorrect opening signal time", result, err)
	}
}

func TestAudioSinglePeaksAreNotCalledClippingAndFindingsBounded(t *testing.T) {
	values := make([]float32, 8000)
	values[123] = 1
	values[125] = -1
	result, err := scanAudioPCM(context.Background(), bytes.NewReader(pcmFixture(values)), 8000, 1)
	if err != nil || len(result.ranges) != 0 || result.NearFullScaleSamples != 2 {
		t.Fatal("isolated peaks invented clipping", result, err)
	}
	values = make([]float32, 8000*30)
	for i := 0; i < len(values); i += 1600 {
		values[i], values[i+1], values[i+2] = 1, 1, 1
	}
	result, err = scanAudioPCM(context.Background(), bytes.NewReader(pcmFixture(values)), 8000, 1)
	if err != nil || len(result.ranges) != 100 || !result.truncated || result.NearFullScaleSamples != 450 {
		t.Fatal("findings not bounded or totals incomplete", result, err)
	}
}

func TestQualityMeasuresRealClippedAndSilentAudioWithoutKey(t *testing.T) {
	_, _, directory := renderFixture(t)
	exports := filepath.Join(directory, "exports")
	os.MkdirAll(exports, 0700)
	for _, silent := range []bool{false, true} {
		name, expression := "explicit-clipped-audio-fixture.mp4", "if(lt(mod(t\\,0.4)\\,0.1)\\,1\\,0.1)"
		if silent {
			name, expression = "explicit-silent-audio-fixture.mp4", "0"
		}
		file := filepath.Join(exports, name)
		if _, err := run(context.Background(), "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30", "-f", "lavfi", "-i", "aevalsrc="+expression+":s=48000", "-t", "1", "-c:v", "libx264", "-c:a", "alac", file); err != nil {
			t.Fatal(err)
		}
		p := Project{Directory: directory, Aspect: "16:9", FPS: 30, Clips: []Clip{{SourceOutMS: 1000}}, Jobs: []Job{{ID: "audio_fixture", Kind: "export", State: "completed", OutputPath: file}}}
		report, err := InspectLatestExport(context.Background(), p)
		if err != nil {
			t.Fatal(err)
		}
		if !report.Decodable || report.Audio == nil || report.Audio.Silent != silent || report.Audio.SampleRate != 48000 || report.Audio.Channels != 1 {
			t.Fatal("audio measurements missing", report)
		}
		code := "audio_clipping"
		if silent {
			code = "audio_silent"
		}
		found := false
		for _, finding := range report.Findings {
			if finding.Code == code {
				found = true
			}
		}
		if !found {
			t.Fatal("missing measured finding", code, report)
		}
		if !silent && (report.Audio.IntegratedLUFS == nil || report.Audio.TruePeakDBTP == nil || report.Audio.NearFullScaleSamples == 0) {
			t.Fatal("loudness or peak measurement missing", report.Audio)
		}
		if silent && report.Audio.IntegratedLUFS != nil {
			t.Fatal("invented silence loudness", report.Audio)
		}
	}
}

func TestLoudnessSummaryDoesNotStoreLogs(t *testing.T) {
	result := readLoudness(strings.NewReader("irrelevant provider/path\nIntegrated loudness:\n I: -18.4 LUFS\nTrue peak:\n Peak: -1.7 dBFS\n"))
	if result.err != nil || result.integrated == nil || *result.integrated != -18.4 || result.truePeak == nil || *result.truePeak != -1.7 {
		t.Fatal("invalid summary", result)
	}
}

func TestAudioCandidatesRespectStreamStartTime(t *testing.T) {
	_, _, directory := renderFixture(t)
	exports := filepath.Join(directory, "exports")
	os.MkdirAll(exports, 0700)
	file := filepath.Join(exports, "explicit-delayed-audio-fixture.mp4")
	if _, err := run(context.Background(), "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30", "-itsoffset", "0.25", "-f", "lavfi", "-i", "aevalsrc=1:s=48000", "-t", "1", "-c:v", "libx264", "-c:a", "alac", file); err != nil {
		t.Fatal(err)
	}
	p := Project{Directory: directory, Aspect: "16:9", FPS: 30, Clips: []Clip{{SourceOutMS: 1000}}, Jobs: []Job{{ID: "offset_fixture", Kind: "export", State: "completed", OutputPath: file}}}
	report, err := InspectLatestExport(context.Background(), p)
	if err != nil {
		t.Fatal(err)
	}
	if report.Audio == nil || math.Abs(report.Audio.StartMS-250) > 2 {
		t.Fatal("missing actual stream offset", report.Audio)
	}
	found := false
	for _, finding := range report.Findings {
		if finding.Code == "audio_clipping" {
			found = true
			if finding.StartMS == nil || math.Abs(*finding.StartMS-250) > 2 {
				t.Fatal("candidate not located on video timeline", finding)
			}
		}
	}
	if !found {
		t.Fatal("missing clipping evidence")
	}
}
