package editor

import (
	"context"
	"errors"
	"io"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"unicode/utf8"
)

type DeliveryInputs struct {
	Video     string
	Size      int64
	Subtitles []byte
	Cover     []byte
	Quality   QualityReport
}

// PrepareDelivery reuses the full registered-export quality/path checks. It
// never substitutes current editor subtitles for the actual exported sidecar.
func PrepareDelivery(ctx context.Context, p Project, atMS int64) (DeliveryInputs, error) {
	var result DeliveryInputs
	report, err := InspectLatestExport(ctx, p)
	if err != nil {
		return result, err
	}
	if atMS < 0 || float64(atMS) >= report.DurationMS || math.IsNaN(report.DurationMS) || math.IsInf(report.DurationMS, 0) {
		return result, errors.New("封面时间必须位于实际成片时长内")
	}
	video := filepath.Join(p.Directory, report.File)
	info, err := os.Lstat(video)
	if err != nil || !info.Mode().IsRegular() || info.Size() > 1<<30 {
		return result, errors.New("资料包仅支持不超过1GB的常规MP4文件")
	}
	srt := strings.TrimSuffix(video, ".mp4") + ".srt"
	real, err := filepath.EvalSymlinks(srt)
	directory, dirErr := filepath.EvalSymlinks(p.Directory)
	if err != nil || dirErr != nil || real != filepath.Join(directory, strings.TrimSuffix(report.File, ".mp4")+".srt") {
		return result, errors.New("成片对应的SRT缺失或是符号链接，请重新导出")
	}
	subtitleInfo, err := os.Lstat(srt)
	if err != nil || !subtitleInfo.Mode().IsRegular() || subtitleInfo.Size() > 8<<20 {
		return result, errors.New("成片SRT不可读或超过8MB")
	}
	subtitleFile, err := os.Open(srt)
	if err != nil {
		return result, err
	}
	subtitles, err := io.ReadAll(io.LimitReader(subtitleFile, (8<<20)+1))
	subtitleFile.Close()
	if err != nil || len(subtitles) > 8<<20 || !utf8.Valid(subtitles) {
		return result, errors.New("成片SRT不是有效UTF-8文件")
	}
	cmd := exec.CommandContext(ctx, binary("ffmpeg"), "-nostdin", "-hide_banner", "-loglevel", "error", "-ss", strconv.FormatFloat(float64(atMS)/1000, 'f', 3, 64), "-i", video, "-map", "0:v:0", "-an", "-sn", "-frames:v", "1", "-vf", "scale=1280:1280:force_original_aspect_ratio=decrease", "-q:v", "2", "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1")
	cmd.Stderr = io.Discard
	pipe, err := cmd.StdoutPipe()
	if err != nil {
		return result, err
	}
	if err = cmd.Start(); err != nil {
		return result, errors.New("无法启动成片封面截图")
	}
	cover, readErr := io.ReadAll(io.LimitReader(pipe, (4<<20)+1))
	if readErr != nil || len(cover) > 4<<20 {
		_ = cmd.Process.Kill()
	}
	waitErr := cmd.Wait()
	if ctx.Err() != nil {
		return result, ctx.Err()
	}
	if readErr != nil || waitErr != nil || len(cover) < 4 || len(cover) > 4<<20 || cover[0] != 0xff || cover[1] != 0xd8 {
		return result, errors.New("未取得有效成片JPEG封面，请选择更早的画面")
	}
	return DeliveryInputs{video, info.Size(), subtitles, cover, report}, nil
}
