package motion

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestExportQueueRecoversPublishedFileAndKeepsPinnedJobs(t *testing.T) {
	dataDir := t.TempDir()
	open := func() *Store {
		t.Helper()
		store, err := Open(dataDir)
		if err != nil {
			t.Fatal(err)
		}
		return store
	}
	change := func(store *Store, input ExportQueueRequest) ExportQueueResult {
		t.Helper()
		result, err := store.ChangeExportQueue(input)
		if err != nil {
			t.Fatal(err)
		}
		return result
	}
	store := open()
	spec := ExportQueueRequest{
		Action: "add", Title: "First", Target: ExportTarget{"series", `"` + strings.Repeat("1", 64) + `"`},
		Resolution: "720p", FPS: 24, LufsTarget: -16,
	}
	first := change(store, spec).Job
	spec.Title, spec.FPS = "Second", 30
	second := change(store, spec).Job
	change(store, ExportQueueRequest{Action: "start", ID: first.ID})
	if _, err := store.ChangeExportQueue(ExportQueueRequest{Action: "start", ID: second.ID}); err == nil {
		t.Fatal("started a second simultaneous export")
	}
	file := "ClipForge-series.mp4"
	output := filepath.Join(store.projectsDir, "series", "exports", file)
	if err := os.MkdirAll(filepath.Dir(output), 0o755); err != nil {
		t.Fatal(err)
	}
	body := []byte("publication recovery fixture")
	change(store, ExportQueueRequest{Action: "publish", ID: first.ID, File: file, SHA256: packageSHA(body)})
	if err := os.WriteFile(output, body, 0o644); err != nil {
		t.Fatal(err)
	}
	if job := change(store, ExportQueueRequest{Action: "list"}).Jobs[0]; job.Status != "running" {
		t.Fatalf("live export recovered early: %+v", job)
	}

	store = open()
	jobs := change(store, ExportQueueRequest{Action: "list"}).Jobs
	if len(jobs) != 2 || jobs[0].Status != "done" || jobs[0].SHA256 != packageSHA(body) || jobs[1] != *second {
		t.Fatalf("restart lost export or pinned settings: %+v", jobs)
	}
	if _, err := store.ChangeExportQueue(ExportQueueRequest{Action: "retry", ID: first.ID}); err == nil {
		t.Fatal("accepted retry of an already published file")
	}
	change(store, ExportQueueRequest{Action: "start", ID: second.ID})
	change(store, ExportQueueRequest{Action: "publish", ID: second.ID, File: file, SHA256: packageSHA([]byte("different bytes"))})
	store = open()
	failed := change(store, ExportQueueRequest{Action: "list"}).Jobs[1]
	if failed.Status != "failed" || failed.Error == "" || failed.File != "" {
		t.Fatalf("interrupted render matched an unrelated output: %+v", failed)
	}
	retried := change(store, ExportQueueRequest{Action: "retry", ID: second.ID}).Job
	if *retried != *second {
		t.Fatalf("retry changed pinned settings: %+v", retried)
	}
}
