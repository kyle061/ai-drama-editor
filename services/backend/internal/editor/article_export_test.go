package editor

import (
	"auto-studio/backend/internal/edl"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestArticleExportChecksItsOwnFileAndRequiresCommittedSource(t *testing.T) {
	renderer, request, directory := renderFixture(t)
	doc, err := edl.Validate(request.EDL)
	if err != nil {
		t.Fatal(err)
	}
	doc.Project.Revision = 7
	subtitleMode := "burn-in"
	doc.Render.SubtitleMode = &subtitleMode
	request.EDL, err = edl.Serialize(doc)
	if err != nil {
		t.Fatal(err)
	}
	request.Assets[0].ContentSHA256, err = qualityHash(context.Background(), request.Assets[0].Path)
	if err != nil {
		t.Fatal(err)
	}
	saved, err := projectFromEDL(Project{FormatVersion: 1, ID: doc.Project.Id, Directory: directory, Assets: request.Assets}, doc)
	if err != nil {
		t.Fatal(err)
	}
	saved.Revision = doc.Project.Revision
	saved.History = []History{{ID: "article_edit", Operations: []AtomicRecord{{
		Type: "registerAsset", Parameters: json.RawMessage(`{"productionSource":{"taskId":"article_task","timing":"proportional-plan"}}`),
	}}}}
	projectFile := filepath.Join(directory, "project.json")
	data, err := json.Marshal(saved)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(projectFile, data, 0600); err != nil {
		t.Fatal(err)
	}
	request.Article = &ArticleExportSource{TaskID: "other_task", OperationID: "article_edit"}
	if _, err := renderer.Start(request); err == nil {
		t.Fatal("accepted an unrelated production task")
	}
	request.Article.TaskID = "article_task"
	// A request may identify a saved revision but cannot replace its edit.
	doc.Tracks[0].Clips = doc.Tracks[0].Clips[:1]
	doc.Subtitles = []edl.EdlSubtitle{}
	request.EDL, err = edl.Serialize(doc)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := renderer.Start(request); err != nil {
		t.Fatal(err)
	}
	job := awaitRender(t, renderer, request.ID)
	if job.State != "completed" || job.Quality == nil || !job.Quality.Decodable || job.QualityError != "" ||
		job.Quality.JobID != request.ID || job.Quality.ExpectedDurationMS != duration(saved) || !job.Quality.HasAudio || job.Quality.Width != int(doc.Project.Resolution.Width) {
		t.Fatal("completed export did not run quality inspection", job)
	}
	hash, err := qualityHash(context.Background(), job.OutputPath)
	if err != nil || hash != job.Quality.SHA256 {
		t.Fatal("report did not inspect this render", err)
	}
	undo, err := snapshot(saved)
	if err != nil {
		t.Fatal(err)
	}
	saved.Undo = append(saved.Undo, undo)
	saved.Jobs = append(saved.Jobs, Job{
		ID: job.ID, Kind: "export", State: job.State, ArticleExport: request.Article, Quality: job.Quality,
	})
	restored, err := RestoreHistory(saved, false)
	if err != nil {
		t.Fatal(err)
	}
	if len(restored.Jobs) != 1 || restored.Jobs[0].ArticleExport == nil || restored.Jobs[0].Quality == nil ||
		restored.Jobs[0].Quality.SHA256 != hash {
		t.Fatal("undo discarded the article export receipt")
	}
	if replay, err := renderer.Start(request); err != nil || replay.OutputPath != job.OutputPath {
		t.Fatal("same render unexpectedly ran again", err)
	}
	if err := os.WriteFile(request.Assets[0].Path, []byte("changed after assembly"), 0600); err != nil {
		t.Fatal(err)
	}
	request.ID = "changed_asset_job"
	if _, err := renderer.Start(request); err != nil {
		t.Fatal(err)
	}
	changed := awaitRender(t, renderer, request.ID)
	if changed.State != "failed" || changed.OutputPath != "" || changed.Quality != nil {
		t.Fatal("rendered media that no longer matched its registration", changed)
	}
	assertRenderClean(t, directory, 2)
}
