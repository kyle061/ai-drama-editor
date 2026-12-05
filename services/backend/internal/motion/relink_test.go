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

func TestMovedFolderRelinksOnlyOriginalReferenceBytes(t *testing.T) {
	store, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveProjectTimeline("proj_default", json.RawMessage(testPackageTimeline)); err != nil {
		t.Fatal(err)
	}
	timeline, err := os.ReadFile(store.timelinePath)
	if err != nil {
		t.Fatal(err)
	}
	folder := t.TempDir()
	var original []AssetRecord
	for i, name := range []string{"场景 甲.MP4", "旁白.wav"} {
		kind := []string{"video", "audio"}[i]
		asset := AssetRecord{
			ID: "reference-" + kind, Name: name, StoredName: name, Mode: "linked", Kind: kind,
			LocalPath: filepath.Join(folder, name), URL: "/__motion/linked/reference-" + kind,
			SHA256: packageSHA([]byte(name)), Probe: json.RawMessage(`{"ok":true,"durationSec":1.25}`),
		}
		if err := os.WriteFile(asset.LocalPath, []byte(name), 0600); err != nil {
			t.Fatal(err)
		}
		saved, _, err := store.UpsertAsset(asset)
		if err != nil {
			t.Fatal(err)
		}
		original = append(original, saved)
	}
	moved := filepath.Join(t.TempDir(), "搬移后 素材")
	if err := os.Rename(folder, moved); err != nil {
		t.Fatal(err)
	}
	moved, err = filepath.EvalSymlinks(moved)
	if err != nil {
		t.Fatal(err)
	}
	wrong := filepath.Join(moved, original[1].Name)
	if err := os.WriteFile(wrong, []byte("different audio"), 0600); err != nil {
		t.Fatal(err)
	}
	result, err := store.RelinkReferences(context.Background(), ReferenceRelinkRequest{
		IDs: []string{original[0].ID, original[1].ID}, Source: moved,
	})
	if err != nil || len(result.Linked) != 1 || len(result.Errors) != 1 ||
		!strings.Contains(result.Errors[0].Error, "SHA-256") {
		t.Fatalf("different bytes should leave only that reference offline: %+v %v", result, err)
	}
	recovered := result.Linked[0]
	var probe bytes.Buffer
	if err := json.Compact(&probe, recovered.Probe); err != nil {
		t.Fatal(err)
	}
	if recovered.ID != original[0].ID || recovered.URL != original[0].URL || recovered.SHA256 != original[0].SHA256 ||
		recovered.LocalPath != filepath.Join(moved, original[0].Name) || recovered.Missing || !bytes.Equal(probe.Bytes(), original[0].Probe) {
		t.Fatalf("relink changed media identity or probe: %+v", recovered)
	}
	for _, item := range store.ListAssets() {
		if item.ID == original[1].ID && (!item.Missing || item.LocalPath != original[1].LocalPath) {
			t.Fatalf("failed lookup changed the offline binding: %+v", item)
		}
	}
	renamed := filepath.Join(moved, "正确旁白.wav")
	if err := os.WriteFile(renamed, []byte(original[1].Name), 0600); err != nil {
		t.Fatal(err)
	}
	one, err := store.RelinkReferences(context.Background(), ReferenceRelinkRequest{ID: original[1].ID, Source: renamed})
	if err != nil || len(one.Linked) != 1 || one.Linked[0].URL != original[1].URL {
		t.Fatalf("single file lookup could not restore renamed media: %+v %v", one, err)
	}
	res, err := store.RelinkReferences(context.Background(), ReferenceRelinkRequest{ID: original[1].ID, Source: wrong})
	if err != nil || len(res.Errors) != 1 || len(res.Linked) != 0 {
		t.Fatalf("relink attempted to replace an online reference: %+v %v", res, err)
	}
	after, err := os.ReadFile(store.timelinePath)
	if err != nil || !bytes.Equal(after, timeline) {
		t.Fatal("relink modified the timeline")
	}
}
