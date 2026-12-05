package workflow

import (
	"auto-studio/backend/internal/editor"
	"context"
	"encoding/binary"
	"errors"
	"io"
	"math"
	"os"
	"strings"
)

const articleMusicName = "轻柔脉冲.wav"

// An instrumental bed with a soft arpeggio and no percussion or vocals.
// WAV samples are independent of the editable clip volume and fades.
func articleMusicWAV(ctx context.Context, durationMS int64) ([]byte, error) {
	const rate, beat = 24000, 60.0 / 88
	if durationMS < 100 || durationMS > 300000 {
		return nil, errors.New("讲解配乐时长超出范围")
	}
	samples := int(durationMS) * (rate / 1000)
	data := make([]byte, 44+2*samples)
	copy(data, "RIFF")
	binary.LittleEndian.PutUint32(data[4:], uint32(len(data)-8))
	copy(data[8:], "WAVEfmt ")
	binary.LittleEndian.PutUint32(data[16:], 16)
	binary.LittleEndian.PutUint16(data[20:], 1)
	binary.LittleEndian.PutUint16(data[22:], 1)
	binary.LittleEndian.PutUint32(data[24:], rate)
	binary.LittleEndian.PutUint32(data[28:], rate*2)
	binary.LittleEndian.PutUint16(data[32:], 2)
	binary.LittleEndian.PutUint16(data[34:], 16)
	copy(data[36:], "data")
	binary.LittleEndian.PutUint32(data[40:], uint32(2*samples))

	chords := [][3]float64{{130.81, 164.81, 196}, {98, 123.47, 146.83}, {110, 130.81, 164.81}, {87.31, 110, 130.81}}
	arp := [...]int{0, 2, 1, 2, 0, 1, 2, 1}
	for i := 0; i < samples; i++ {
		if i%rate == 0 {
			if err := ctx.Err(); err != nil {
				return nil, err
			}
		}
		t := float64(i) / rate
		bar := int(t / (4 * beat))
		barTime := t - float64(bar)*(4*beat)
		chord := chords[bar%len(chords)]
		pad := 0.0
		for _, note := range chord {
			pad += math.Sin(2*math.Pi*note*barTime) + .12*math.Sin(4*math.Pi*note*barTime)
		}
		barEnvelope := min(1, barTime/.08, (4*beat-barTime)/.12)
		step := min(len(arp)-1, int(barTime/(beat/2)))
		age := barTime - float64(step)*(beat/2)
		pluck := math.Sin(4*math.Pi*chord[arp[step]]*age) * min(1, age/.015, (beat/2-age)/.04) * math.Exp(-10*age)
		value := int16((.09*pad*barEnvelope + .13*pluck) * 32767)
		binary.LittleEndian.PutUint16(data[44+i*2:], uint16(value))
	}
	return data, ctx.Err()
}

func articleMusicCopyPath(p editor.Project, voiceID string) (string, error) {
	voicePath, err := articleVoiceCopyPath(p, voiceID)
	if err != nil {
		return "", err
	}
	return strings.TrimSuffix(voicePath, ".wav") + ".music.wav", nil
}

func (e *Engine) importArticleMusic(ctx context.Context, p editor.Project, voiceID string, durationMS int64) (editor.ImportResult, string, error) {
	file, err := articleMusicCopyPath(p, voiceID)
	if err != nil {
		return editor.ImportResult{}, "", err
	}
	data, err := articleMusicWAV(ctx, durationMS)
	if err != nil {
		return editor.ImportResult{}, "", err
	}
	target, err := os.OpenFile(file, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return editor.ImportResult{}, "", err
	}
	keep := false
	defer func() {
		if !keep {
			_ = os.Remove(file)
		}
	}()
	_, writeErr := target.Write(data)
	if closeErr := target.Close(); writeErr != nil || closeErr != nil {
		return editor.ImportResult{}, "", errors.Join(writeErr, closeErr)
	}
	renderer, err := editor.NewRenderer(e.directory)
	if err != nil {
		return editor.ImportResult{}, "", err
	}
	result, err := renderer.PrepareImport(ctx, editor.ImportRequest{Project: p, Path: file, Name: articleMusicName, AudioRole: "music"})
	if err != nil {
		return editor.ImportResult{}, "", err
	}
	asset := result.Project.Assets[len(result.Project.Assets)-1]
	if asset.ContentSHA256 != digest(data) || math.Abs(asset.DurationMS-float64(durationMS)) > .1 {
		return editor.ImportResult{}, "", errors.New("讲解配乐副本摘要或时长不一致")
	}
	keep = true
	return result, file, nil
}

func verifyArticleMusic(ctx context.Context, p editor.Project, voiceID string, durationMS int64) error {
	file, err := articleMusicCopyPath(p, voiceID)
	if err != nil {
		return err
	}
	expected, err := articleMusicWAV(ctx, durationMS)
	if err != nil {
		return err
	}
	info, err := os.Lstat(file)
	if err != nil || !info.Mode().IsRegular() || info.Size() != int64(len(expected)) {
		return errors.New("讲解配乐副本缺失或已变化")
	}
	copy, err := os.Open(file)
	if err != nil {
		return err
	}
	defer copy.Close()
	actual, err := io.ReadAll(io.LimitReader(copy, int64(len(expected))+1))
	if err != nil || digest(actual) != digest(expected) {
		return errors.New("讲解配乐副本摘要已变化")
	}
	return ctx.Err()
}
