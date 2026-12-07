package editor

import (
	"context"
	"errors"
)

// CheckImageFrame confirms the registered image contains a decodable picture.
func CheckImageFrame(ctx context.Context, file string) error {
	pixel, err := run(ctx, "ffmpeg", "-v", "error", "-xerror", "-protocol_whitelist", "file,pipe",
		"-i", file, "-map", "0:v:0", "-frames:v", "1",
		"-vf", "scale=1:1", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1")
	if err != nil || len(pixel) != 3 {
		return errors.New("照片无法完整解码，请重新导入")
	}
	return nil
}
