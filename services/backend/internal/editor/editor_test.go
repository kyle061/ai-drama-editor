package editor

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func number(value float64) *float64 { return &value }
func fixture(t *testing.T) (*Store, Project) {
	t.Helper()
	store, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	p, err := store.Create("原子操作验证", "16:9")
	if err != nil {
		t.Fatal(err)
	}
	p.Assets = []Asset{{ID: "asset", Name: "explicit-test-fixture.mp4", Kind: "video", Path: filepath.Join(p.Directory, "test.mp4"), Origin: "import", DurationMS: 3000, HasAudio: true, Status: "ready", AnalysisStatus: "none"}}
	p.Clips = []Clip{{ID: "clip", AssetID: "asset", Track: "video", SourceOutMS: 3000, Volume: 1, CropX: 0.5, CropY: 0.5, AudioStatus: "native"}}
	p.Cues = []Cue{{ID: "cue", GroupID: "group", ClipID: "clip", Language: "zh", Role: "source", Text: "明确标注的测试字幕", OffsetMS: 500, DurationMS: 2000, ManualProof: true, Origin: "manual", Quality: "source"}}
	p.Extra["script"] = json.RawMessage(`{"title":"existing document","body":"preserve this","style":"","targetDurationMs":60000,"aspect":"16:9","source":"user"}`)
	if err = store.save(p); err != nil {
		t.Fatal(err)
	}
	return store, p
}
func TestAtomicSplitUndoAndMetadata(t *testing.T) {
	s, p := fixture(t)
	defer s.Close()
	preview, err := s.Edit(p.ID, "分割", []Command{{Type: "split", ClipID: "clip", AtMS: number(1000), RightID: "right"}})
	if err != nil {
		t.Fatal(err)
	}
	before, err := s.Get(p.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(before.Clips) != 1 {
		t.Fatal("prepare changed live state")
	}
	if err = s.Discard(p.ID, preview.ID); err != nil {
		t.Fatal(err)
	}
	preview, err = s.Edit(p.ID, "分割", []Command{{Type: "split", ClipID: "clip", AtMS: number(1000), RightID: "right"}})
	if err != nil {
		t.Fatal(err)
	}
	next, err := s.Confirm(p.ID, preview.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(next.Clips) != 2 || len(next.Cues) != 2 || !next.Cues[1].ManualProof || next.Revision != 1 || len(next.History[0].Operations) != 1 {
		t.Fatal("split did not preserve atomic cue semantics")
	}
	again, err := s.Confirm(p.ID, preview.ID)
	if err != nil || again.Revision != 1 {
		t.Fatal("confirmation not idempotent")
	}
	undo, err := s.UndoRedo(p.ID, false)
	if err != nil {
		t.Fatal(err)
	}
	next, err = s.Confirm(p.ID, undo.ID)
	if err != nil || len(next.Clips) != 1 || next.Revision != 2 {
		t.Fatal("undo failed", err)
	}
	redo, err := s.UndoRedo(p.ID, true)
	if err != nil {
		t.Fatal(err)
	}
	next, err = s.Confirm(p.ID, redo.ID)
	if err != nil || len(next.Clips) != 2 || next.Revision != 3 {
		t.Fatal("redo failed", err)
	}
	reopened, err := Open(s.directory)
	if err != nil {
		t.Fatal(err)
	}
	saved, err := reopened.Get(p.ID)
	if err != nil {
		t.Fatal(err)
	}
	if string(saved.Extra["script"]) != string(p.Extra["script"]) {
		var a, b any
		_ = json.Unmarshal(saved.Extra["script"], &a)
		_ = json.Unmarshal(p.Extra["script"], &b)
		aJSON, _ := json.Marshal(a)
		bJSON, _ := json.Marshal(b)
		if string(aJSON) != string(bJSON) {
			t.Fatal("legacy metadata overwritten")
		}
	}
}
func TestConflictBatchFailureAndDiskFailure(t *testing.T) {
	s, p := fixture(t)
	defer s.Close()
	if _, err := s.Edit(p.ID, "错误批次", []Command{{Type: "setVolume", ClipID: "clip", Volume: number(0.5)}, {Type: "split", ClipID: "clip", AtMS: number(1), RightID: "bad"}}); err == nil {
		t.Fatal("invalid batch accepted")
	}
	live, _ := s.Get(p.ID)
	if live.Clips[0].Volume != 1 {
		t.Fatal("partial batch published")
	}
	a, err := s.Edit(p.ID, "音量", []Command{{Type: "setVolume", ClipID: "clip", Volume: number(0.8)}})
	if err != nil {
		t.Fatal(err)
	}
	b, err := s.Edit(p.ID, "焦点", []Command{{Type: "setCrop", ClipID: "clip", CropX: number(0.4), CropY: number(0.5)}})
	if err != nil {
		t.Fatal(err)
	}
	s.write = func(string, []byte) error { return errors.New("test disk full") }
	if _, err = s.Confirm(p.ID, a.ID); err == nil {
		t.Fatal("disk error hidden")
	}
	live, _ = s.Get(p.ID)
	if live.Clips[0].Volume != 1 {
		t.Fatal("unsaved draft published")
	}
	s.write = writeAtomic
	if _, err = s.Confirm(p.ID, a.ID); err != nil {
		t.Fatal(err)
	}
	if _, err = s.Confirm(p.ID, b.ID); err == nil {
		t.Fatal("stale draft accepted")
	}
	data, err := os.ReadFile(filepath.Join(p.Directory, "project.json"))
	if err != nil {
		t.Fatal(err)
	}
	var disk Project
	if err = json.Unmarshal(data, &disk); err != nil || disk.Clips[0].Volume != 0.8 {
		t.Fatal("saved state mismatch")
	}
}
func TestEDLRestoreAndProfileUndo(t *testing.T) {
	s, p := fixture(t)
	defer s.Close()
	doc, err := s.EDL(p.ID)
	if err != nil {
		t.Fatal(err)
	}
	doc.Project.Name = "恢复后的名称"
	data, err := json.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	preview, err := s.RestoreEDL(p.ID, data)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.Confirm(p.ID, preview.ID); err != nil {
		t.Fatal(err)
	}
	undo, err := s.UndoRedo(p.ID, false)
	if err != nil {
		t.Fatal(err)
	}
	next, err := s.Confirm(p.ID, undo.ID)
	if err != nil || next.Name != p.Name {
		t.Fatal("profile did not restore", err)
	}
	doc.Project.Id = "another-project"
	data, _ = json.Marshal(doc)
	if _, err = s.RestoreEDL(p.ID, data); err == nil {
		t.Fatal("cross-project EDL accepted")
	}
}

func TestDetachedCommandsPreserveProjectAndRollbackBatch(t *testing.T) {
	s, p := fixture(t)
	defer s.Close()
	before, err := json.Marshal(p)
	if err != nil {
		t.Fatal(err)
	}
	result, err := ApplyCommands(p, []Command{{Type: "setVolume", ClipID: "clip", Volume: number(.25)}, {Type: "move", ClipID: "missing", TimelineInMS: number(0)}})
	if err == nil || result.Project.ID != "" {
		t.Fatal("invalid batch returned a partial result")
	}
	after, _ := json.Marshal(p)
	if string(before) != string(after) {
		t.Fatal("failed batch mutated caller")
	}
	saved, err := s.Get(p.ID)
	if err != nil || saved.Clips[0].Volume != 1 {
		t.Fatal("detached call wrote Store", err)
	}
	result, err = ApplyCommands(p, []Command{{Type: "setVolume", ClipID: "clip", Volume: number(.25)}})
	if err != nil {
		t.Fatal(err)
	}
	if result.Project.Clips[0].Volume != .25 || len(result.Operations) != 1 || result.Operations[0].Before.Clips[0].Volume != 1 {
		t.Fatal("incorrect atomic records")
	}
	if string(result.Project.Extra["script"]) != string(p.Extra["script"]) {
		t.Fatal("unknown project data lost")
	}
	if p.Clips[0].Volume != 1 {
		t.Fatal("detached success mutated caller")
	}
}
