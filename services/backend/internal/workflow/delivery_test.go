package workflow

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"image/jpeg"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestRealDeliveryArchiveUsesExportedFilesAndReviewedCopy(t *testing.T) {
	voiceBinaries(t)
	e, root := fixture(t)
	root = e.directory
	if _, err := e.SaveTemplate(publicationDefinition()); err != nil {
		t.Fatal(err)
	}
	directory := filepath.Join(root, "projects/prj_test")
	exports := filepath.Join(directory, "exports")
	os.MkdirAll(exports, 0700)
	video := filepath.Join(exports, "explicit-package-fixture.mp4")
	binary := os.Getenv("AUTO_STUDIO_FFMPEG")
	if binary == "" {
		binary = "ffmpeg"
	}
	if data, err := exec.Command(binary, "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000", "-t", "2", "-c:v", "libx264", "-c:a", "aac", "-pix_fmt", "yuv420p", video).CombinedOutput(); err != nil {
		t.Fatal(err, string(data))
	}
	subtitles := []byte("1\n00:00:00,200 --> 00:00:01,500\nActual exported sidecar fixture\n")
	srt := strings.TrimSuffix(video, ".mp4") + ".srt"
	os.WriteFile(srt, subtitles, 0600)
	projectFile := filepath.Join(directory, "project.json")
	data, _ := os.ReadFile(projectFile)
	var project map[string]any
	json.Unmarshal(data, &project)
	project["jobs"] = []map[string]string{{"id": "export_fixture", "kind": "export", "state": "completed", "outputPath": video}}
	data, _ = json.Marshal(project)
	os.WriteFile(projectFile, data, 0600)
	beforeVideo, _ := os.ReadFile(video)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.Write([]byte(publicationReceipt)) }))
	defer server.Close()
	if err := e.ConfigureBridge(server.URL+"/internal/production-tool", strings.Repeat("x", 32)); err != nil {
		t.Fatal(err)
	}
	task, err := e.CreateAgent(AgentRequest{WorkflowID: "publish-copy", ProjectID: "prj_test", RequestID: "delivery-fixture", Mode: "copilot", Article: "Explicit delivery fixture", ProviderID: "fixture", TargetSeconds: 60})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = e.CreateDelivery(context.Background(), task.ID, task.Revision, 0); err == nil {
		t.Fatal("unapproved task packaged")
	}
	task = await(t, e, control(t, e, task, "start").ID, Waiting)
	copy := &PublishCopy{Title: "人工审核标题", Description: "准确的测试说明", Hashtags: []string{"测试"}, CoverText: "审核封面文字"}
	if _, err = e.Control(task.ID, Control{Action: "approve", NodeID: "review", Revision: task.Revision, PublishCopy: copy}); err != nil {
		t.Fatal(err)
	}
	task = await(t, e, task.ID, Succeeded)
	if _, err = e.CreateDelivery(context.Background(), task.ID, task.Revision-1, 0); err == nil {
		t.Fatal("stale revision accepted")
	}
	if _, err = e.CreateDelivery(context.Background(), task.ID, task.Revision, 3000); err == nil {
		t.Fatal("out of range cover time accepted")
	}
	record, err := e.CreateDelivery(context.Background(), task.ID, task.Revision, 500)
	if err != nil {
		t.Fatal(err)
	}
	if len(record.Files) != 6 || len(record.SHA256) != 64 || record.Size <= 0 {
		t.Fatal(record)
	}
	file, err := e.DeliveryArchive(context.Background(), task.ID, record.ID)
	if err != nil {
		t.Fatal(err)
	}
	archive, err := zip.NewReader(file, record.Size)
	if err != nil {
		t.Fatal(err)
	}
	entries := map[string][]byte{}
	for _, entry := range archive.File {
		reader, err := entry.Open()
		if err != nil {
			t.Fatal(err)
		}
		content, err := io.ReadAll(reader)
		reader.Close()
		if err != nil {
			t.Fatal(err)
		}
		entries[entry.Name] = content
	}
	file.Close()
	for _, name := range []string{"video.mp4", "subtitles.srt", "cover.jpg", "publication.txt", "publication.json", "quality-report.json", "manifest.json"} {
		if entries[name] == nil {
			t.Fatal("missing file", name)
		}
	}
	if len(entries) != 7 || string(entries["video.mp4"]) != string(beforeVideo) || string(entries["subtitles.srt"]) != string(subtitles) || !strings.Contains(string(entries["publication.txt"]), copy.Title) {
		t.Fatal("archive did not preserve source or review")
	}
	for _, item := range record.Files {
		if item.SHA256 != digestBytes(entries[item.Name]) || item.Size != int64(len(entries[item.Name])) {
			t.Fatal("bad manifest digest", item.Name)
		}
	}
	cover, err := jpeg.DecodeConfig(strings.NewReader(string(entries["cover.jpg"])))
	if err != nil || cover.Width > 1280 || cover.Height > 1280 || cover.Width <= 0 {
		t.Fatal("invalid cover", err, cover)
	}
	if !strings.Contains(string(entries["quality-report.json"]), `"decodable": true`) {
		t.Fatal("actual quality report missing")
	}
	same, err := e.CreateDelivery(context.Background(), task.ID, task.Revision, 500)
	if err != nil || same.SHA256 != record.SHA256 || same.CreatedAt != record.CreatedAt {
		t.Fatal("repeated request regenerated artifact", err)
	}
	publication := verifyPublicationJournal(t, e, root, task, record)
	after, _ := os.ReadFile(projectFile)
	afterVideo, _ := os.ReadFile(video)
	if string(after) != string(data) || string(afterVideo) != string(beforeVideo) {
		t.Fatal("packaging modified original")
	}
	os.Remove(srt)
	os.Symlink(video, srt)
	if _, err = e.CreateDelivery(context.Background(), task.ID, task.Revision, 600); err == nil {
		t.Fatal("symlink sidecar accepted")
	}
	// Simulate a process crash after the ZIP rename but before record commit.
	bundleDir := filepath.Join(root, "production/deliveries")
	recordFile := filepath.Join(bundleDir, record.ID+".json")
	os.Remove(recordFile)
	staleTemp := filepath.Join(bundleDir, ".bundle-123.tmp")
	freshTemp := filepath.Join(bundleDir, ".bundle-456.tmp")
	foreignTemp := filepath.Join(bundleDir, "original-file.tmp")
	linkedTemp := filepath.Join(bundleDir, ".bundle-789.tmp")
	for _, path := range []string{staleTemp, freshTemp, foreignTemp} {
		os.WriteFile(path, []byte("scratch"), 0600)
	}
	old := time.Now().Add(-25 * time.Hour)
	os.Chtimes(staleTemp, old, old)
	os.Chtimes(foreignTemp, old, old)
	os.Symlink(video, linkedTemp)
	e.Close()
	reopened, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	listed, err := reopened.Deliveries(context.Background(), task.ID)
	if err != nil || len(listed) != 1 || listed[0].SHA256 != record.SHA256 || listed[0].CreatedAt != record.CreatedAt {
		t.Fatal("crash archive was not recovered exactly", err, listed)
	}
	retained, err := reopened.Publications(context.Background(), task.ID, record.ID)
	auditBefore, _ := json.Marshal(publication)
	auditAfter, _ := json.Marshal(retained)
	if err != nil || string(auditBefore) != string(auditAfter) {
		t.Fatal("ZIP descriptor recovery lost manual publication audit", err)
	}
	if _, err := os.Lstat(staleTemp); !os.IsNotExist(err) {
		t.Fatal("expired application scratch was not collected")
	}
	for _, path := range []string{freshTemp, foreignTemp, linkedTemp, video} {
		if _, err := os.Lstat(path); err != nil {
			t.Fatal("recovery deleted a protected file", path, err)
		}
	}
	file, err = reopened.DeliveryArchive(context.Background(), task.ID, record.ID)
	if err != nil {
		t.Fatal("archive not durable", err)
	}
	file.Close()
	listed, err = reopened.Deliveries(context.Background(), task.ID)
	if err != nil || len(listed) != 1 || listed[0].SHA256 != record.SHA256 || listed[0].CoverAtMS != 500 {
		t.Fatal("persisted package not discoverable after restart", err, listed)
	}
	if _, err = reopened.Deliveries(context.Background(), "task_missing"); err == nil {
		t.Fatal("unknown task packages accepted")
	}
	if _, err = reopened.DeliveryArchive(context.Background(), task.ID, "../../elsewhere"); err == nil {
		t.Fatal("unsafe identifier accepted")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err = reopened.CreateDelivery(ctx, task.ID, task.Revision, 500); err == nil {
		t.Fatal("cancel ignored")
	}
	archiveFile := filepath.Join(root, "production/deliveries", record.ID+".zip")
	originalArchive, _ := os.ReadFile(archiveFile)
	os.WriteFile(archiveFile, make([]byte, record.Size), 0600)
	if _, err = reopened.DeliveryArchive(context.Background(), task.ID, record.ID); err == nil {
		t.Fatal("tampered zip accepted")
	}
	if _, err = reopened.Publications(context.Background(), task.ID, record.ID); err == nil {
		t.Fatal("tampered package journal accepted")
	}
	os.Remove(recordFile)
	if _, err := reopened.Deliveries(context.Background(), task.ID); err == nil {
		t.Fatal("partial ZIP recovered")
	}
	if _, err := os.Lstat(recordFile); !os.IsNotExist(err) {
		t.Fatal("invalid record committed")
	}
	if data, _ := os.ReadFile(archiveFile); len(data) != len(originalArchive) {
		t.Fatal("invalid ZIP removed")
	}
	// Self-consistent checksums cannot replace the task's approved text.
	entries["publication.txt"] = []byte("Unapproved replacement")
	var manifest map[string]any
	json.Unmarshal(entries["manifest.json"], &manifest)
	files := append([]DeliveryFile(nil), record.Files...)
	for i := range files {
		if files[i].Name == "publication.txt" {
			files[i].Size = int64(len(entries["publication.txt"]))
			files[i].SHA256 = digestBytes(entries["publication.txt"])
		}
	}
	manifest["files"] = files
	entries["manifest.json"], _ = json.Marshal(manifest)
	var forged bytes.Buffer
	w := zip.NewWriter(&forged)
	for name, data := range entries {
		entry, _ := w.CreateHeader(&zip.FileHeader{Name: name, Method: zip.Store})
		entry.Write(data)
	}
	w.Close()
	os.WriteFile(archiveFile, forged.Bytes(), 0600)
	if _, err := reopened.Deliveries(context.Background(), task.ID); err == nil {
		t.Fatal("unapproved content recovered")
	}
	if data, _ := os.ReadFile(archiveFile); !bytes.Equal(data, forged.Bytes()) {
		t.Fatal("invalid orphan ZIP changed")
	}
	if _, err := os.Lstat(recordFile); !os.IsNotExist(err) {
		t.Fatal("unapproved content committed")
	}
}

func TestDeliveryRetentionLimitsPreserveExistingFiles(t *testing.T) {
	dir := t.TempDir()
	for i := 0; i < 8; i++ {
		id := "bundle_" + strings.Repeat(string(rune('0'+i)), 32)
		data, _ := json.Marshal(DeliveryRecord{ID: id, TaskID: "task_fixture"})
		if err := os.WriteFile(filepath.Join(dir, id+".json"), data, 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := deliveryCapacity(dir, "task_fixture", 100); err == nil {
		t.Fatal("per-task retention limit ignored")
	}
	entries, _ := os.ReadDir(dir)
	if len(entries) != 8 {
		t.Fatal("existing records deleted")
	}
	if err := deliveryCapacity(dir, "different_task", 100); err != nil {
		t.Fatal("unrelated task blocked", err)
	}
	large := filepath.Join(dir, "bundle_"+strings.Repeat("f", 32)+".zip")
	f, err := os.OpenFile(large, os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		t.Fatal(err)
	}
	if err = f.Truncate(4 << 30); err != nil {
		f.Close()
		t.Fatal(err)
	}
	f.Close()
	if err = deliveryCapacity(dir, "different_task", 1); err == nil {
		t.Fatal("workspace byte limit ignored")
	}
	if _, err = os.Stat(large); err != nil {
		t.Fatal("existing package removed", err)
	}
}
