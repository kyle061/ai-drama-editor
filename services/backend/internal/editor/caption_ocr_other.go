//go:build !windows

package editor

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
)

func captionOCRCommand(ctx context.Context, paths []string) *exec.Cmd {
	if runtime.GOOS != "darwin" {
		return nil
	}
	exe, err := os.Executable()
	if err != nil {
		return nil
	}
	return exec.CommandContext(ctx, filepath.Join(filepath.Dir(exe), "clipforge-vision"), paths...)
}
