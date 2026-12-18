package motion

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPackageVersionsStayWithClonedProject(t *testing.T) {
	ctx := context.Background()
	store, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	raw := json.RawMessage(testPackageTimeline)
	if _, err := store.SaveProjectTimeline("proj_default", raw); err != nil {
		t.Fatal(err)
	}
	before, err := os.ReadFile(store.timelinePath)
	if err != nil {
		t.Fatal(err)
	}
	version := packageVersion{
		ID: "v_origin", CreatedAt: "2026-12-04T16:00:00.250Z", Reason: "命名初稿",
		ProjectID: "proj_default", Timeline: raw,
	}
	data, err := json.Marshal(version)
	if err != nil {
		t.Fatal(err)
	}
	legacyFile := filepath.Join(store.baseDir, "history", version.ID+".json")
	if err := writeFileAtomic(legacyFile, data); err != nil {
		t.Fatal(err)
	}

	id := strings.Repeat("f", 32)
	stage := packageTestStage(t, store, id)
	tag := "\"" + packageSHA(before) + "\""
	target := PackageVersionTarget{ID: version.ID, Tag: "\"" + packageSHA(data) + "\""}
	if _, err := store.ExportPackage(ctx, id, "proj_default", tag, nil, []PackageVersionTarget{target}); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(filepath.Join(stage, "export.zip"), filepath.Join(stage, "upload.zip")); err != nil {
		t.Fatal(err)
	}
	preview, err := store.PreviewPackage(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if len(preview.Versions) != 1 || preview.Versions[0].Reason != version.Reason ||
		preview.Versions[0].CreatedAt != version.CreatedAt || preview.Versions[0].ProjectID != "" {
		t.Fatalf("unexpected portable version: %+v", preview.Versions)
	}
	staged := filepath.Join(stage, "preview-versions.json")
	stagedVersions, err := os.ReadFile(staged)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(staged, []byte("[]"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := store.ImportPackage(ctx, id, preview.Digest); err == nil {
		t.Fatal("import accepted modified version staging")
	}
	if len(store.ListProjects().Projects) != 1 {
		t.Fatal("rejected import published a project")
	}
	if err := os.WriteFile(staged, stagedVersions, 0600); err != nil {
		t.Fatal(err)
	}
	imported, err := store.ImportPackage(ctx, id, preview.Digest)
	if err != nil {
		t.Fatal(err)
	}
	versionPath := filepath.Join(store.projectsDir, imported.Project.ID, "history", version.ID+".json")
	restoredData, err := os.ReadFile(versionPath)
	if err != nil {
		t.Fatal(err)
	}
	restored, err := readPackageVersion(restoredData)
	if err != nil || restored.ProjectID != imported.Project.ID || restored.ID != version.ID ||
		restored.CreatedAt != version.CreatedAt || restored.Reason != version.Reason ||
		!strings.Contains(string(restored.Timeline), imported.Project.Title) {
		t.Fatalf("unexpected restored version: %+v %v", restored, err)
	}
	if legacy, err := os.ReadFile(legacyFile); err != nil || string(legacy) != string(data) {
		t.Fatal("version import overwrote the original record")
	}
	if timeline, err := os.ReadFile(store.timelinePath); err != nil || string(timeline) != string(before) {
		t.Fatal("import modified the active timeline")
	}
	versionTag := "\"" + packageSHA(restoredData) + "\""
	if _, err := store.readSelectedPackageVersion(imported.Project.ID, PackageVersionTarget{ID: version.ID, Tag: versionTag}); err != nil {
		t.Fatalf("imported version could not be exported again: %v", err)
	}
	if _, err := store.readSelectedPackageVersion("proj_default", PackageVersionTarget{ID: version.ID, Tag: versionTag}); err == nil {
		t.Fatal("version read crossed project scope")
	}
}
