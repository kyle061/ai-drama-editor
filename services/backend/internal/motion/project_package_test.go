package motion

import (
	"archive/zip"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const testPackageTimeline = `{"title":"迁移验收","width":1280,"height":720,"fps":24,"durationSec":2.5,"motionTrack":[],"mediaTrack":[],"audioTracks":[],"subtitleTrack":[{"id":"cue","start":0,"end":1,"text":"测试","words":[{"text":"测试","start":0.2,"end":0.85}]}]}`

func packageTestStage(t *testing.T, store *Store, id string) string {
	t.Helper()
	stage := filepath.Join(store.baseDir, ".project-packages", id)
	if err := os.MkdirAll(stage, 0700); err != nil {
		t.Fatal(err)
	}
	return stage
}

func TestPackageImportKeepsOpenProjectAndWordTiming(t *testing.T) {
	ctx := context.Background()
	store, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	raw := json.RawMessage(testPackageTimeline)
	if _, err := store.SaveProjectTimeline("proj_default", raw); err != nil {
		t.Fatal(err)
	}
	saved, err := os.ReadFile(store.timelinePath)
	if err != nil {
		t.Fatal(err)
	}
	id := strings.Repeat("a", 32)
	stage := packageTestStage(t, store, id)
	tag := `"` + packageSHA(saved) + `"`
	if _, err := store.ExportPackage(ctx, id, "proj_default", tag, nil, nil); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(filepath.Join(stage, "export.zip"), filepath.Join(stage, "upload.zip")); err != nil {
		t.Fatal(err)
	}
	preview, err := store.PreviewPackage(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.ImportPackage(ctx, id, "stale"); err == nil {
		t.Fatal("saved with an invalid preview digest")
	}
	result, err := store.ImportPackage(ctx, id, preview.Digest)
	if err != nil {
		t.Fatal(err)
	}
	repeated, err := store.ImportPackage(ctx, id, preview.Digest)
	if err != nil || repeated.Project.ID != result.Project.ID || len(repeated.Index.Projects) != 2 {
		t.Fatalf("duplicate save changed the index: %+v %v", repeated, err)
	}
	if result.Project.Title != "迁移验收（导入 1）" || result.Index.ActiveProjectID != "proj_default" {
		t.Fatalf("import changed the open project or failed to resolve the name: %+v", result)
	}
	current, err := os.ReadFile(store.timelinePath)
	if err != nil || string(current) != string(saved) {
		t.Fatal("import modified the open timeline")
	}
	_, timeline, err := store.SwitchProject(result.Project.ID)
	if err != nil || !strings.Contains(string(timeline), `"end": 0.85`) {
		t.Fatalf("reopened timeline lost word timing: %s %v", timeline, err)
	}
}

func TestPackagePreviewRejectsInvalidMediaBeforePublication(t *testing.T) {
	for _, test := range []struct {
		name, reference, mediaFile, zipFile, checksum, message string
	}{
		{"checksum", "asset://media/0001.wav", "media/0001.wav", "media/0001.wav", strings.Repeat("0", 64), "SHA-256"},
		{"unknown reference", "https://example.com/audio.wav", "media/0001.wav", "media/0001.wav", packageSHA([]byte("test")), "未登记"},
		{"invalid path", "asset://media/0001.wav", "media/0001.wav", "../0001.wav", packageSHA([]byte("test")), "工程包"},
	} {
		t.Run(test.name, func(t *testing.T) {
			store, err := Open(t.TempDir())
			if err != nil {
				t.Fatal(err)
			}
			id := strings.Repeat("b", 32)
			stage := packageTestStage(t, store, id)
			f, err := os.Create(filepath.Join(stage, "upload.zip"))
			if err != nil {
				t.Fatal(err)
			}
			archive := zip.NewWriter(f)
			timeline := strings.Replace(testPackageTimeline, `"audioTracks":[]`,
				`"audioTracks":[{"id":"audio","src":"`+test.reference+`","start":0,"end":2}]`, 1)
			manifest := packageManifest{Format: "motion-package-1", TimelineSHA: packageSHA([]byte(timeline)), Media: []PackageMedia{{
				File: test.mediaFile, Name: "a.wav", Kind: "audio", SHA: test.checksum, Bytes: 4,
			}}}
			metadata, err := json.Marshal(manifest)
			if err != nil {
				t.Fatal(err)
			}
			for name, contents := range map[string]string{"timeline.json": timeline, "manifest.json": string(metadata), test.zipFile: "test"} {
				w, err := archive.Create(name)
				if err != nil {
					t.Fatal(err)
				}
				if _, err := w.Write([]byte(contents)); err != nil {
					t.Fatal(err)
				}
			}
			if err := archive.Close(); err != nil {
				t.Fatal(err)
			}
			if err := f.Close(); err != nil {
				t.Fatal(err)
			}
			if _, err := store.PreviewPackage(context.Background(), id); err == nil || !strings.Contains(err.Error(), test.message) {
				t.Fatalf("unexpected preview result: %v", err)
			}
			if len(store.ListAssets()) != 0 || len(store.ListProjects().Projects) != 0 {
				t.Fatal("preview changed the workspace")
			}
		})
	}
}

func TestPackageReopenCleansOnlyUnpublishedImport(t *testing.T) {
	root := t.TempDir()
	store, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	stopped := strings.Repeat("d", 32)
	finished := strings.Repeat("e", 32)
	for _, id := range []string{stopped, finished} {
		stage := packageTestStage(t, store, id)
		if err := os.WriteFile(filepath.Join(stage, "committing"), nil, 0600); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := store.SaveProjectTimeline("proj_default", json.RawMessage(testPackageTimeline)); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveProjectTimeline("proj_package_"+finished, json.RawMessage(testPackageTimeline)); err != nil {
		t.Fatal(err)
	}
	stoppedFolder := filepath.Join(store.projectsDir, "proj_package_"+stopped)
	if err := os.Mkdir(stoppedFolder, 0700); err != nil {
		t.Fatal(err)
	}
	assetPaths := []string{}
	for _, id := range []string{stopped, finished} {
		name := "package_" + id + "_0001.wav"
		media := filepath.Join(store.baseDir, "media", name)
		if err := writeFileAtomic(media, []byte("test")); err != nil {
			t.Fatal(err)
		}
		if _, _, err := store.UpsertAsset(AssetRecord{Mode: "copy", StoredName: name, LocalPath: media}); err != nil {
			t.Fatal(err)
		}
		assetPaths = append(assetPaths, media)
	}
	reopened, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	assets := reopened.ListAssets()
	if len(assets) != 1 || assets[0].LocalPath != assetPaths[1] || assets[0].Missing {
		t.Fatalf("recovery changed published assets: %+v", assets)
	}
	for _, file := range []string{stoppedFolder, assetPaths[0]} {
		if _, err := os.Stat(file); !os.IsNotExist(err) {
			t.Fatalf("incomplete import was not cleaned: %s %v", file, err)
		}
	}
}
