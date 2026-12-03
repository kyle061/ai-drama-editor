package editor

import (
	"auto-studio/backend/internal/edl"
	"context"
	byteorder "encoding/binary"
	"encoding/json"
	"math"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestMusicFitKeepsTimelineAndFades(t *testing.T) {
	s, p := fixture(t)
	defer s.Close()
	overlay := p.Clips[0]
	overlay.ID, overlay.VideoLayer = "overlay", 1
	overlay.TimelineInMS, overlay.SourceInMS = 2222.123456, 654.345678
	p.Clips = append(p.Clips, overlay)
	p.Assets = append(p.Assets, Asset{ID: "song", Name: "music-test-fixture.wav", Kind: "audio", DurationMS: 8000, HasAudio: true, Status: "ready"})
	music := Clip{ID: "music", Track: "audio", AssetID: "song", TimelineInMS: 1350.456789, SourceInMS: 438.123456, SourceOutMS: 5600, AudioFadeInMS: 300, AudioFadeOutMS: 700, Volume: 0.3, AudioStatus: "native"}
	later := Clip{ID: "later", Track: "audio", AssetID: "song", TimelineInMS: 7000, SourceOutMS: 150, Locked: true, Volume: 0.3, AudioStatus: "native"}
	p.Clips = append(p.Clips, music, later)
	commands, err := MusicFitCommands(p, music.ID)
	if err != nil || len(commands) != 1 || commands[0].Type != "trim" || commands[0].Ripple == nil || *commands[0].Ripple {
		t.Fatalf("expected one non-ripple trim, got %+v, %v", commands, err)
	}
	result, err := ApplyCommands(p, commands)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(result.Project.Clips[0:2], p.Clips[0:2]) || !reflect.DeepEqual(result.Project.Clips[3], later) || !reflect.DeepEqual(p.Clips[2], music) || result.Project.Revision != p.Revision {
		t.Fatal("preparation changed the existing project or shifted unrelated clips")
	}
	fitted := result.Project.Clips[2]
	if fitted.TimelineInMS != music.TimelineInMS || fitted.SourceInMS != music.SourceInMS || fitted.AudioFadeInMS != music.AudioFadeInMS || fitted.AudioFadeOutMS != music.AudioFadeOutMS || fitted.Volume != music.Volume {
		t.Fatalf("expected original music attributes, got %+v", fitted)
	}
	edl, err := ProjectEDL(result.Project)
	if err != nil {
		t.Fatal(err)
	}
	picture, audio := edl.Tracks[1].Clips[0], edl.Tracks[2].Clips[0]
	if audio.TimelineStart+audio.TimelineDuration != picture.TimelineStart+picture.TimelineDuration {
		t.Fatal("EDL music end does not match the last visible picture tick")
	}
}

func TestMusicFitShortensOnlyOutgoingFade(t *testing.T) {
	s, p := fixture(t)
	defer s.Close()
	p.Assets = append(p.Assets, Asset{ID: "song", Name: "music-test-fixture.wav", Kind: "audio", DurationMS: 6000, HasAudio: true, Status: "ready"})
	music := Clip{ID: "music", Track: "audio", AssetID: "song", TimelineInMS: 2200, SourceInMS: 125, SourceOutMS: 3000, AudioFadeInMS: 300, AudioFadeOutMS: 700, Volume: 0.3, AudioStatus: "native"}
	p.Clips = append(p.Clips, music)
	commands, err := MusicFitCommands(p, music.ID)
	if err != nil || len(commands) != 2 || commands[0].Type != "setAudioFades" || commands[1].Type != "trim" {
		t.Fatalf("expected atomic fade update and trim, got %+v, %v", commands, err)
	}
	result, err := ApplyCommands(p, commands)
	if err != nil {
		t.Fatal(err)
	}
	fitted := result.Project.Clips[1]
	if fitted.AudioFadeInMS != 300 || fitted.AudioFadeOutMS != 500 || fitted.SourceOutMS != 925 {
		t.Fatalf("unexpected trim or fades %+v", fitted)
	}
	for _, tc := range []struct {
		name      string
		clip      Clip
		noPicture bool
		message   string
	}{
		{name: "no picture", clip: music, noPicture: true, message: "没有画面"},
		{name: "already inside", clip: Clip{TimelineInMS: 100, SourceOutMS: 2000}, message: "已在画面范围内"},
		{name: "starts beyond picture", clip: Clip{TimelineInMS: 3000, SourceOutMS: 1000}, message: "不足 40 毫秒"},
		{name: "fade-in too long", clip: Clip{TimelineInMS: 2200, SourceOutMS: 2000, AudioFadeInMS: 900}, message: "先缩短淡入"},
		{name: "locked", clip: Clip{TimelineInMS: 2200, SourceOutMS: 2000, Locked: true}, message: "已锁定"},
		{name: "must keep", clip: Clip{TimelineInMS: 2200, SourceOutMS: 2000, MustKeep: true}, message: "先解除必保设置"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p := p
			audio := tc.clip
			audio.ID, audio.Track, audio.AssetID = music.ID, music.Track, music.AssetID
			p.Clips = []Clip{p.Clips[0], audio}
			if tc.noPicture {
				p.Clips = p.Clips[1:]
			}
			commands, err := MusicFitCommands(p, music.ID)
			if err == nil || !strings.Contains(err.Error(), tc.message) || len(commands) != 0 {
				t.Fatalf("expected no commands and error containing %q, got %+v, %v", tc.message, commands, err)
			}
		})
	}
}

func TestMusicFitRendersIndependentAudioThroughPictureEnd(t *testing.T) {
	renderer, request, directory := renderFixture(t)
	backgroundFile := filepath.Join(directory, "imports", "music-fit-test-sine.wav")
	ctx := context.Background()
	if _, err := run(ctx, "ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=660:sample_rate=48000", "-t", "2", backgroundFile); err != nil {
		t.Fatal(err)
	}
	background := Asset{ID: "asset_music", Kind: "audio", Path: backgroundFile, Name: "music-fit-test-sine.wav", DurationMS: 2000, HasAudio: true, Status: "ready"}
	video := Clip{ID: "picture", Track: "video", AssetID: request.Assets[0].ID, SourceOutMS: 1000, CropX: .5, CropY: .5, AudioStatus: "none"}
	music := Clip{ID: "music", Track: "audio", AssetID: background.ID, TimelineInMS: 200, SourceInMS: 100, SourceOutMS: 2000, AudioFadeInMS: 100, AudioFadeOutMS: 200, Volume: .8, AudioStatus: "native"}
	p := Project{ID: filepath.Base(directory), Name: "音乐片段导出测试", Aspect: "16:9", FPS: 30, Assets: append(request.Assets, background), Clips: []Clip{video, music}, Cues: []Cue{}}
	commands, err := MusicFitCommands(p, music.ID)
	if err != nil {
		t.Fatal(err)
	}
	result, err := ApplyCommands(p, commands)
	if err != nil {
		t.Fatal(err)
	}
	doc, err := ProjectEDL(result.Project)
	if err != nil {
		t.Fatal(err)
	}
	request.EDL, err = edl.Serialize(doc)
	if err != nil {
		t.Fatal(err)
	}
	request.Assets = result.Project.Assets
	if _, err := renderer.Start(request); err != nil {
		t.Fatal(err)
	}
	job := awaitRender(t, renderer, request.ID)
	if job.State != "completed" {
		t.Fatal(job.Error)
	}
	metadata, err := run(ctx, "ffprobe", "-v", "error", "-show_entries", "format=duration:stream=codec_name", "-of", "json", job.OutputPath)
	if err != nil {
		t.Fatal(err)
	}
	var info struct {
		Format struct {
			Duration float64 `json:"duration,string"`
		} `json:"format"`
		Streams []struct {
			Codec string `json:"codec_name"`
		} `json:"streams"`
	}
	if err := json.Unmarshal(metadata, &info); err != nil {
		t.Fatal(err)
	}
	if math.Abs(info.Format.Duration-1) > .06 || len(info.Streams) != 2 || info.Streams[0].Codec != "h264" || info.Streams[1].Codec != "aac" {
		t.Fatalf("expected one-second H.264/AAC output, got %s", metadata)
	}
	pcm, err := run(ctx, "ffmpeg", "-v", "error", "-ss", "0.4", "-i", job.OutputPath, "-t", "0.1", "-vn", "-ac", "1", "-f", "f32le", "pipe:1")
	if err != nil {
		t.Fatal(err)
	}
	for offset := 0; offset+4 <= len(pcm); offset += 4 {
		if sample := math.Float32frombits(byteorder.LittleEndian.Uint32(pcm[offset : offset+4])); sample > .03 {
			return
		}
	}
	t.Fatal("music was missing from decoded output")
}
