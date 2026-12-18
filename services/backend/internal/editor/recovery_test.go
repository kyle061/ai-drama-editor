package editor

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestDetachedHistoryKeepsRemoteFactsAndRemovesOptionalContent(t *testing.T) {
	s, p := fixture(t)
	defer s.Close()
	delete(p.Extra, "script")
	p.Extra["activePlanId"] = json.RawMessage(`"plan"`)
	p.Extra["plans"] = json.RawMessage(`[{"id":"plan","budgetSpent":1,"steps":[{"status":"pending"},{"status":"completed"}],"future":{"keep":true}}]`)
	old, err := snapshot(p)
	if err != nil {
		t.Fatal(err)
	}
	p.Undo = []json.RawMessage{old}
	p.Name = "当前名称"
	p.Revision = 12
	p.Clips[0].Volume = 2
	p.Extra["script"] = json.RawMessage(`{"title":"new script"}`)
	p.Extra["plans"] = json.RawMessage(`[{"id":"plan","budgetSpent":9,"steps":[]}]`)
	p.Extra["generationTasks"] = json.RawMessage(`[{"id":"explicit-test-receipt","state":"submitted","providerTaskId":"remote"}]`)
	p.Extra["deliverables"] = json.RawMessage(`[{"id":"explicit-test-export","path":"local-export.mp4"}]`)
	p.Extra["futureProjectMetadata"] = json.RawMessage(`{"keep":true}`)
	p.Assets = append(p.Assets, Asset{ID: "generated", Name: "explicit-generated-test.mp4", Kind: "video", DurationMS: 3000, Status: "ready", Origin: "generated"})
	input, _ := json.Marshal(p)
	disk, _ := os.ReadFile(filepath.Join(p.Directory, "project.json"))
	next, err := RestoreHistory(p, false)
	if err != nil {
		t.Fatal(err)
	}
	if next.Name == p.Name || next.Clips[0].Volume != 1 || next.Revision != 12 || len(next.Undo) != 0 || len(next.Redo) != 1 || len(next.Assets) != 2 {
		t.Fatal("incorrect history result")
	}
	if _, ok := next.Extra["script"]; ok {
		t.Fatal("missing optional script was not removed")
	}
	for _, key := range []string{"generationTasks", "deliverables", "futureProjectMetadata"} {
		if string(next.Extra[key]) != string(p.Extra[key]) {
			t.Fatal("remote fact or unknown metadata changed", key)
		}
	}
	plans, _ := objects(next.Extra["plans"])
	if string(plans[0]["budgetSpent"]) != "9" || string(plans[0]["invalidated"]) != "true" || string(plans[0]["future"]) != `{"keep":true}` {
		t.Fatal("cost or plan invalidation lost", string(next.Extra["plans"]))
	}
	steps, _ := objects(plans[0]["steps"])
	if string(steps[0]["status"]) != `"invalidated"` || string(steps[1]["status"]) != `"completed"` {
		t.Fatal("restored plan could replay completed steps")
	}
	redo, err := RestoreHistory(next, true)
	if err != nil || redo.Name != p.Name || redo.Clips[0].Volume != 2 || redo.Revision != 12 || len(redo.Redo) != 0 || len(redo.Assets) != 2 {
		t.Fatal("redo failed", err)
	}
	after, _ := json.Marshal(p)
	if string(input) != string(after) {
		t.Fatal("detached operation modified caller")
	}
	afterDisk, _ := os.ReadFile(filepath.Join(p.Directory, "project.json"))
	if string(disk) != string(afterDisk) {
		t.Fatal("detached operation wrote project")
	}
}

func TestHistoryRejectsCorruptionAndProtectsIdentity(t *testing.T) {
	s, p := fixture(t)
	defer s.Close()
	data, _ := snapshot(p)
	var content map[string]json.RawMessage
	_ = json.Unmarshal(data, &content)
	content["id"] = json.RawMessage(`"other"`)
	content["directory"] = json.RawMessage(`"/outside"`)
	content["mutationGeneration"] = json.RawMessage(`0`)
	content["profile"] = json.RawMessage(`{"name":"safe","directory":"/outside","id":"other"}`)
	data, _ = json.Marshal(content)
	p.Undo = []json.RawMessage{data}
	p.Revision = 10
	next, err := RestoreHistory(p, false)
	if err != nil || next.ID != p.ID || next.Directory != p.Directory || next.Revision != 10 || next.Name != "safe" {
		t.Fatal("snapshot changed protected fields", err)
	}
	content["clips"] = json.RawMessage(`[{"id":"invalid","sourceOutMs":-1}]`)
	data, _ = json.Marshal(content)
	p.Undo = []json.RawMessage{data}
	if _, err = RestoreHistory(p, false); err == nil {
		t.Fatal("corrupted timeline accepted")
	}
	if len(p.Undo) != 1 || p.Clips[0].Volume != 1 {
		t.Fatal("failed history changed caller")
	}
	for _, damaged := range []string{"null", "{}", `{"assets":[],"clips":null,"cues":[]}`} {
		p.Undo = []json.RawMessage{json.RawMessage(damaged)}
		if _, err = RestoreHistory(p, false); err == nil {
			t.Fatal("accepted damaged history", damaged)
		}
	}
}

func TestOldSnapshotWithoutProfileKeepsCurrentSettings(t *testing.T) {
	s, p := fixture(t)
	defer s.Close()
	delete(p.Extra, "activePlanId")
	data, _ := snapshot(p)
	var content map[string]json.RawMessage
	_ = json.Unmarshal(data, &content)
	delete(content, "profile")
	data, _ = json.Marshal(content)
	p.Undo = []json.RawMessage{data}
	p.Name = "保留当前工程设置"
	p.Aspect = "1:1"
	p.Extra["activePlanId"] = json.RawMessage(`"new-plan"`)
	next, err := RestoreHistory(p, false)
	if err != nil || next.Name != p.Name || next.Aspect != "1:1" {
		t.Fatal("old snapshot changed current settings", err)
	}
	if _, ok := next.Extra["activePlanId"]; ok {
		t.Fatal("old snapshot retained a newer active plan")
	}
}

func TestDetachedTimelineRecoverySupportsLegacyAndPreservesIdentity(t *testing.T) {
	s, p := fixture(t)
	defer s.Close()
	p.Revision = 9
	p.Clips[0].ShotID = "preserved-shot"
	doc, _ := protocol(p)
	doc.Project.Name = "恢复名称"
	doc.Tracks[0].Clips[0].ShotId = nil
	doc.Tracks[0].Clips[0].Volume = 0.25
	data, _ := json.Marshal(doc)
	next, err := RestoreTimeline(p, data)
	if err != nil || next.Revision != 9 || next.Name != "恢复名称" || next.Clips[0].Volume != .25 || next.Clips[0].ShotID != "preserved-shot" {
		t.Fatal("v2 restore failed", err)
	}
	legacy := view(p)
	legacy.Clips = append([]Clip(nil), p.Clips...)
	legacy.Clips[0].Volume = .5
	data, _ = json.Marshal(legacy)
	next, err = RestoreTimeline(p, data)
	if err != nil || next.Clips[0].Volume != .5 || next.Revision != 9 {
		t.Fatal("legacy restore failed", err)
	}
	if p.Clips[0].Volume != 1 {
		t.Fatal("recovery changed caller")
	}
	doc.Project.Id = "another-project"
	data, _ = json.Marshal(doc)
	if _, err = RestoreTimeline(p, data); err == nil {
		t.Fatal("accepted cross-project recovery")
	}
	doc.Project.Id = p.ID
	doc.Assets[0].DurationTicks++
	data, _ = json.Marshal(doc)
	if _, err = RestoreTimeline(p, data); err == nil {
		t.Fatal("accepted changed asset registration")
	}
}
