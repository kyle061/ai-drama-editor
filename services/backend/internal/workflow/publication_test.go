package workflow

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
)

const publicationReceipt = `{"result":{"title":"模型原稿","description":"仅用于测试的说明","hashtags":["测试","剪辑"],"coverText":"测试封面文字"},"providerId":"fixture","model":"fixture-model","usage":{"inputTokens":20,"outputTokens":10},"costUSD":null}`

func TestPublicationReviewKeepsOriginalAndDurableCorrections(t *testing.T) {
	e, root := fixture(t)
	if _, err := e.SaveTemplate(publicationDefinition()); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(root, "projects/prj_test/project.json")
	before, _ := os.ReadFile(file)
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.Write([]byte(publicationReceipt))
	}))
	defer server.Close()
	if err := e.ConfigureBridge(server.URL+"/internal/production-tool", strings.Repeat("x", 32)); err != nil {
		t.Fatal(err)
	}
	task, err := e.CreateAgent(AgentRequest{WorkflowID: "publish-copy", ProjectID: "prj_test", RequestID: "publication-fixture", Mode: "copilot", Article: "明确的发布文案测试夹具", ProviderID: "fixture", TargetSeconds: 60})
	if err != nil {
		t.Fatal(err)
	}
	copy := &PublishCopy{Title: "人工校对标题", Description: "人工核实的说明", Hashtags: []string{"测试", "视频"}, CoverText: "人工封面文字"}
	if _, err := e.Control(task.ID, Control{Action: "start", Revision: task.Revision, PublishCopy: copy}); err == nil {
		t.Fatal("review accepted outside approval")
	}
	task = control(t, e, task, "start")
	task = await(t, e, task.ID, Waiting)
	for _, bad := range []PublishCopy{
		{Title: " ", Description: "x", CoverText: "x", Hashtags: []string{"tag"}},
		{Title: "x", Description: "x", CoverText: "x", Hashtags: []string{"same", "same"}},
		{Title: "x", Description: "x", CoverText: "x", Hashtags: []string{"with\u00a0space"}},
		{Title: "x", Description: "x", CoverText: strings.Repeat("字", 41), Hashtags: []string{"tag"}},
	} {
		if _, err := e.Control(task.ID, Control{Action: "approve", NodeID: "review", Revision: task.Revision, PublishCopy: &bad}); err == nil {
			t.Fatal("invalid correction accepted", bad)
		}
		unchanged, _ := e.Get(task.ID)
		if unchanged.Revision != task.Revision || unchanged.State != Waiting {
			t.Fatal("invalid review changed task")
		}
	}
	if _, err = e.Control(task.ID, Control{Action: "approve", NodeID: "review", Revision: task.Revision, PublishCopy: copy}); err != nil {
		t.Fatal(err)
	}
	task = await(t, e, task.ID, Succeeded)
	if calls.Load() != 1 || string(task.Steps[1].Output) != publicationReceipt || !strings.Contains(string(task.Steps[2].Output), copy.Title) || !strings.Contains(string(task.Steps[3].Output), `"type":"publish-copy"`) {
		t.Fatal("review rewrote original or lost corrections", task)
	}
	e.Close()
	reopened, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	saved, _ := reopened.Get(task.ID)
	var approved struct {
		PublishCopy PublishCopy `json:"publishCopy"`
		HumanEdited bool        `json:"humanEdited"`
	}
	if json.Unmarshal(saved.Steps[2].Output, &approved) != nil || approved.PublishCopy.Title != copy.Title || !approved.HumanEdited || len(saved.Approvals) != 1 || calls.Load() != 1 {
		t.Fatal("review not durable")
	}
	after, _ := os.ReadFile(file)
	if string(before) != string(after) {
		t.Fatal("publication touched project")
	}
}

func TestNonPublicationApprovalRejectsInjectedCopy(t *testing.T) {
	e, _ := fixture(t)
	task, err := e.Create(CreateRequest{"prj_test", "project-readiness", 1, "injected-copy-fixture"})
	if err != nil {
		t.Fatal(err)
	}
	task = control(t, e, task, "start")
	task = await(t, e, task.ID, Waiting)
	if _, err = e.Control(task.ID, Control{Action: "approve", NodeID: "review", Revision: task.Revision, PublishCopy: &PublishCopy{Title: "injected"}}); err == nil {
		t.Fatal("unrelated approval accepted publication data")
	}
}
