package editor

import (
	"context"
	_ "embed"
	"encoding/base64"
	endian "encoding/binary"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"unicode/utf16"
)

//go:embed vision-text.ps1
var captionOCRScript string

func captionOCRCommand(ctx context.Context, paths []string) *exec.Cmd {
	encoded := utf16.Encode([]rune(captionOCRScript))
	data := make([]byte, len(encoded)*2)
	for i, char := range encoded {
		endian.LittleEndian.PutUint16(data[i*2:], char)
	}
	payload, _ := json.Marshal(paths)
	system := os.Getenv("SystemRoot")
	if !filepath.IsAbs(system) {
		return nil
	}
	cmd := exec.CommandContext(ctx, filepath.Join(system, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
		"-NoLogo", "-NoProfile", "-NonInteractive",
		"-EncodedCommand", base64.StdEncoding.EncodeToString(data))
	cmd.Env = append(cmd.Environ(), "CLIPFORGE_OCR_FRAMES="+string(payload))
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	return cmd
}
