package editor

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
)

type InspectRequest struct {
	ProjectID string `json:"projectId"`
	Path      string `json:"path"`
	Name      string `json:"name"`
}

type Inspection struct {
	Asset    Asset    `json:"asset"`
	Warnings []string `json:"warnings"`
}

// Inspect uses only the application's owned media copy. It does not import a
// second copy or save a project: the original prepare/confirm owns publication.
func (s *Renderer) Inspect(ctx context.Context, request InspectRequest) (Inspection, error) {
	if !renderIdentifier.MatchString(request.ProjectID) || request.Name != filepath.Base(request.Name) || request.Name == "." {
		return Inspection{}, errors.New("无效的媒体登记")
	}
	allowed := map[string]bool{".mp4": true, ".mov": true, ".mkv": true, ".webm": true, ".m4v": true, ".avi": true, ".mp3": true, ".wav": true, ".m4a": true, ".aac": true, ".ogg": true, ".flac": true, ".png": true, ".jpg": true, ".jpeg": true, ".webp": true}
	if !allowed[strings.ToLower(filepath.Ext(request.Name))] {
		return Inspection{}, errors.New("不支持此媒体类型")
	}
	directory := filepath.Join(s.directory, "projects", request.ProjectID)
	realDirectory, err := filepath.EvalSymlinks(directory)
	if err != nil || realDirectory != directory || !within(s.directory, realDirectory) {
		return Inspection{}, errors.New("工程目录不可用")
	}
	file, err := filepath.Abs(request.Path)
	if err != nil {
		return Inspection{}, errors.New("媒体路径不可用")
	}
	file, err = filepath.EvalSymlinks(file)
	if err != nil || !within(directory, file) {
		return Inspection{}, errors.New("媒体副本不属于当前工程")
	}
	input, err := os.Open(file)
	if err != nil {
		return Inspection{}, err
	}
	defer input.Close()
	before, err := input.Stat()
	if err != nil || !before.Mode().IsRegular() || before.Size() > 1<<30 {
		return Inspection{}, errors.New("请选择不超过 1GB 的媒体文件")
	}
	hash := sha256.New()
	buffer := make([]byte, 1<<20)
	for {
		if err := ctx.Err(); err != nil {
			return Inspection{}, err
		}
		n, err := input.Read(buffer)
		if n > 0 {
			if _, err := hash.Write(buffer[:n]); err != nil {
				return Inspection{}, err
			}
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			return Inspection{}, err
		}
	}
	asset, err := probe(ctx, file, request.Name)
	if err != nil {
		return Inspection{}, err
	}
	after, err := os.Stat(file)
	if err != nil || before.Size() != after.Size() || !before.ModTime().Equal(after.ModTime()) {
		return Inspection{}, errors.New("媒体副本在探测期间发生变化，请重新导入")
	}
	asset.ContentSHA256 = hex.EncodeToString(hash.Sum(nil))
	result := Inspection{Asset: asset, Warnings: []string{}}
	if asset.Kind != "audio" {
		thumbnails := filepath.Join(directory, "thumbnails")
		if err := os.MkdirAll(thumbnails, 0700); err != nil {
			return Inspection{}, err
		}
		real, err := filepath.EvalSymlinks(thumbnails)
		if err != nil || !within(directory, real) {
			return Inspection{}, errors.New("缩略图目录不属于当前工程")
		}
		output := filepath.Join(real, asset.ID+".jpg")
		if _, err := run(ctx, "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", file, "-frames:v", "1", "-vf", "scale=320:-2", output); err != nil {
			os.Remove(output)
			if ctx.Err() != nil {
				return Inspection{}, ctx.Err()
			}
			result.Warnings = append(result.Warnings, "缩略图生成失败，素材仍可用于编辑")
		}
	}
	return result, nil
}
