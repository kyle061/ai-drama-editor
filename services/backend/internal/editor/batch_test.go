package editor

import (
	"encoding/json"
	"strings"
	"testing"
)

func batchRaw(p Project, ops string) json.RawMessage {
	return json.RawMessage(`{"base":"` + batchRevision(p) + `","ops":` + ops + `}`)
}
func TestBatchMEPOpsAtomicNonRippleAndStableCutIDs(t *testing.T) {
	s, p := fixture(t)
	defer s.Close()
	before, _ := json.Marshal(p)
	result, err := PrepareBatch(p, batchRaw(p, `[{"op":"cut","clip":"clip","at":1},{"op":"cut","clip":"clip-cut1","at":2},{"op":"remove","clip":"clip-cut1","ripple":true},{"op":"set","clip":"clip-cut1-cut1","field":"volume","value":0.5}]`))
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Project.Clips) != 2 || result.Project.Clips[1].ID != "clip-cut1-cut1" || result.Project.Clips[1].TimelineInMS != 1000 || len(result.Operations) != 4 {
		t.Fatal("wrong cuts, ripple or operation count")
	}
	if !result.Project.Cues[0].ManualProof {
		t.Fatal("manual correction flag lost")
	}
	after, _ := json.Marshal(p)
	if string(before) != string(after) {
		t.Fatal("batch mutated caller")
	}
	// A swap temporarily overlaps, but only the final validated EDL is exposed.
	next, err := PrepareBatch(result.Project, batchRaw(result.Project, `[{"op":"move","clip":"clip","at":1},{"op":"move","clip":"clip-cut1-cut1","at":0}]`))
	if err != nil || next.Project.Clips[0].TimelineInMS != 1000 || next.Project.Clips[1].TimelineInMS != 0 {
		t.Fatal("move unexpectedly rippled", err)
	}
	trimmed, err := PrepareBatch(next.Project, batchRaw(next.Project, `[{"op":"set","clip":"clip-cut1-cut1","field":"time","value":[2,2.5]}]`))
	if err != nil || trimmed.Project.Clips[0].TimelineInMS != 1000 {
		t.Fatal("trim rippled", err)
	}
	added, err := PrepareBatch(trimmed.Project, batchRaw(trimmed.Project, `[{"op":"add","clip":{"id":"append","src":"asset://asset","at":2,"time":[0,1]}}]`))
	if err != nil || len(added.Project.Clips) != 3 {
		t.Fatal("registered add failed", err)
	}
}
func TestBatchRejectsConflictsFilesUnknownFieldsAndAnyPartialCommit(t *testing.T) {
	t.Setenv("AUTO_STUDIO_VIDEO_LAYERS", "0")
	s, p := fixture(t)
	defer s.Close()
	for _, ops := range []string{
		`[{"op":"move","clip":"clip","at":1,"track":"top"}]`,
		`[{"op":"set","clip":"clip","field":"speed","value":2}]`,
		`[{"op":"set","clip":"clip","field":"volume","value":4}]`,
		`[{"op":"set","clip":"clip","field":"volume","value":null}]`,
		`[{"op":"set","clip":"clip","field":"time","value":[null,1]}]`,
		`[{"op":"cut","clip":"clip","at":1},{"op":"remove","clip":"missing"}]`,
		`[{"op":"add","clip":{"src":"file:///etc/passwd","at":0,"time":[0,1]}}]`,
		`[{"op":"add","clip":{"id":"clip","src":"asset://asset","at":3,"time":[0,1]}}]`,
		`[{"op":"file","path":"pages/title.html","text":"<script>run()</script>"}]`,
		`[{"op":"add","clip":{"src":"asset://asset","at":0,"time":[0,1]}}]`,
	} {
		before, _ := json.Marshal(p)
		if _, err := PrepareBatch(p, batchRaw(p, ops)); err == nil {
			t.Fatal("accepted unsupported batch", ops)
		}
		after, _ := json.Marshal(p)
		if string(before) != string(after) {
			t.Fatal("partial batch leaked")
		}
	}
	raw := batchRaw(p, `[{"op":"move","clip":"clip","at":1}]`)
	p.Revision++
	if _, err := PrepareBatch(p, raw); err == nil {
		t.Fatal("stale batch accepted")
	}
	p.Clips[0].Locked = true
	if _, err := PrepareBatch(p, batchRaw(p, `[{"op":"move","clip":"clip","at":1}]`)); err == nil {
		t.Fatal("lock bypassed")
	}
	context, _ := json.Marshal(BatchContext(p))
	if strings.Contains(string(context), p.Directory) || strings.Contains(string(context), "test.mp4\"") {
		t.Fatal("context exposed local path")
	}
}
