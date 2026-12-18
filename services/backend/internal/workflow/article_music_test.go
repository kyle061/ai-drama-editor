package workflow

import (
	"auto-studio/backend/internal/editor"
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestArticleMusicVerifiesPreparedCopy(t *testing.T) {
	ctx := context.Background()
	directory, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	p := editor.Project{Directory: directory}
	const voiceID, duration = "article-voice-test", 701
	file, err := articleMusicCopyPath(p, voiceID)
	if err != nil {
		t.Fatal(err)
	}
	data, err := articleMusicWAV(ctx, duration)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, data, 0600); err != nil {
		t.Fatal(err)
	}
	if err := verifyArticleMusic(ctx, p, voiceID, duration); err != nil {
		t.Fatal(err)
	}
	data[len(data)-1] ^= 1
	if err := os.WriteFile(file, data, 0600); err != nil {
		t.Fatal(err)
	}
	if err := verifyArticleMusic(ctx, p, voiceID, duration); err == nil {
		t.Fatal("accepted a same-size replacement")
	}
}
