package motion

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestRestoreMissingCopyPreservesIDAndTimeline(t *testing.T) {
	store, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveProjectTimeline("proj_default", json.RawMessage(testPackageTimeline)); err != nil {
		t.Fatal(err)
	}
	originalTimeline, err := os.ReadFile(store.timelinePath)
	if err != nil {
		t.Fatal(err)
	}
	mediaDir := filepath.Join(store.baseDir, "media")
	if err := os.Mkdir(mediaDir, 0700); err != nil {
		t.Fatal(err)
	}
	name := "旧素材.mp4"
	dest := filepath.Join(mediaDir, name)
	ref := "/__motion/media/%E6%97%A7%E7%B4%A0%E6%9D%90.mp4"
	data := []byte("original contents for digest comparison")
	asset, _, err := store.UpsertAsset(AssetRecord{
		ID: "asset-original", Mode: "copy", Name: name, StoredName: name, URL: ref,
		LocalPath: dest, SHA256: packageSHA(data), Kind: "video",
	})
	if err != nil {
		t.Fatal(err)
	}
	source := filepath.Join(t.TempDir(), "new location.mp4")
	if err := os.WriteFile(source, []byte("different"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := store.RestoreCopiedAsset(context.Background(), asset.ID, source); err == nil || !strings.Contains(err.Error(), "SHA-256") {
		t.Fatalf("unexpected wrong-file result: %v", err)
	}
	files, err := os.ReadDir(mediaDir)
	if err != nil || len(files) != 0 {
		t.Fatalf("failed restore left material in the active workspace: %v %v", files, err)
	}
	if err := os.WriteFile(source, data, 0600); err != nil {
		t.Fatal(err)
	}
	restored, err := store.RestoreCopiedAsset(context.Background(), asset.ID, source)
	if err != nil || restored.URL != ref || restored.ID != asset.ID || restored.Name != name || restored.Missing {
		t.Fatalf("restore changed the asset: %+v %v", restored, err)
	}
	for _, file := range []string{source, dest} {
		got, err := os.ReadFile(file)
		if err != nil || !bytes.Equal(got, data) {
			t.Fatalf("restore changed the bytes at %s: %v", file, err)
		}
	}
	if _, err := store.RestoreCopiedAsset(context.Background(), asset.ID, source); err == nil {
		t.Fatal("restore tried to overwrite an existing workspace file")
	}
	after, err := os.ReadFile(store.timelinePath)
	if err != nil || !bytes.Equal(after, originalTimeline) {
		t.Fatal("restore modified the timeline")
	}
}
