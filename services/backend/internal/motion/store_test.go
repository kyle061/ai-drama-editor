package motion

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestStoreAtomicProjectsAssetsAndMepValidation(t *testing.T) {
	dir := t.TempDir()
	store, err := Open(dir)
	if err != nil {
		t.Fatalf("open motion store: %v", err)
	}

	tl1 := json.RawMessage(`{"version":"1.0","title":"Go 工程一","width":1080,"height":1920,"fps":30,"durationSec":12}`)
	meta1, err := store.SaveProjectTimeline("proj_1", tl1)
	if err != nil {
		t.Fatalf("save proj_1: %v", err)
	}
	if meta1.Title != "Go 工程一" || meta1.Aspect != "1080x1920" {
		t.Fatalf("unexpected meta1: %+v", meta1)
	}

	// Simulate leftover crashed .tmp file; reading index & switching still works cleanly
	_ = os.WriteFile(filepath.Join(dir, "motion-workspace", "timeline.json.crash.tmp"), []byte("{bad"), 0o644)

	tl2 := json.RawMessage(`{"version":"1.0","title":"Go 工程二","width":1920,"height":1080,"fps":60,"durationSec":18}`)
	if _, err := store.SaveProjectTimeline("proj_2", tl2); err != nil {
		t.Fatalf("save proj_2: %v", err)
	}
	idx, raw, err := store.SwitchProject("proj_2")
	if err != nil {
		t.Fatalf("switch proj_2: %v", err)
	}
	if idx.ActiveProjectID != "proj_2" || len(raw) == 0 {
		t.Fatalf("unexpected switch result: %+v", idx)
	}

	// Asset SHA-256 deduplication and missing-file status check
	sampleFile := filepath.Join(dir, "sample.mp4")
	_ = os.WriteFile(sampleFile, []byte("abc"), 0o644)
	rec1, dup1, err := store.UpsertAsset(AssetRecord{
		Name:      "sample.mp4",
		SHA256:    "deadbeef",
		Mode:      "copy",
		Kind:      "video",
		LocalPath: sampleFile,
		URL:       "/__motion/media/sample.mp4",
	})
	if err != nil || dup1 {
		t.Fatalf("first upsert failed: err=%v dup=%v", err, dup1)
	}
	rec2, dup2, err := store.UpsertAsset(AssetRecord{
		Name:      "sample_copy.mp4",
		SHA256:    "deadbeef",
		Mode:      "copy",
		Kind:      "video",
		LocalPath: sampleFile,
		URL:       "/__motion/media/sample_copy.mp4",
	})
	if err != nil || !dup2 || rec2.ID != rec1.ID {
		t.Fatalf("expected sha256 dedup: rec2=%+v dup2=%v err=%v", rec2, dup2, err)
	}

	_ = os.Remove(sampleFile)
	assets := store.ListAssets()
	if len(assets) != 1 || !assets[0].Missing {
		t.Fatalf("expected missing=true after file removal: %+v", assets)
	}

	// MEP validation: stale revision conflict & track lock rejection
	stale := ValidateMepBatch(MepValidateRequest{
		BaseRevision:    1,
		CurrentRevision: 2,
		Ops:             []MepOpCheck{{Op: "patchSubtitle"}},
	})
	if stale.OK || !stale.Conflict {
		t.Fatalf("expected revision conflict: %+v", stale)
	}

	locked := ValidateMepBatch(MepValidateRequest{
		BaseRevision:    2,
		CurrentRevision: 2,
		LockedTracks:    map[string]bool{"subtitle": true},
		Ops:             []MepOpCheck{{Op: "patchSubtitle"}},
	})
	if locked.OK {
		t.Fatalf("expected subtitle lock rejection: %+v", locked)
	}

	valid := ValidateMepBatch(MepValidateRequest{
		BaseRevision:    2,
		CurrentRevision: 2,
		LockedTracks:    map[string]bool{"subtitle": false},
		Ops:             []MepOpCheck{{Op: "patchSubtitle"}},
	})
	if !valid.OK {
		t.Fatalf("expected valid MEP batch: %+v", valid)
	}

	// Provenance log
	if _, err := store.AppendProvenance(ProvenanceEntry{Stage: "qc", Summary: "Go QC check"}); err != nil {
		t.Fatalf("append provenance: %v", err)
	}
	if logs := store.ListProvenance(); len(logs) != 1 || logs[0].Stage != "qc" {
		t.Fatalf("unexpected provenance logs: %+v", logs)
	}
}
