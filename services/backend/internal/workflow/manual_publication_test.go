package workflow

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"sync"
	"testing"
)

func TestPublicationInputRejectsUnsafeURLsAndUnknownStates(t *testing.T) {
	valid := PublicationUpdate{RequestID: "manual_test", Platform: "douyin", Status: "published", URL: "https://example.invalid/video", Note: "明确手动记录"}
	if !validPublication(valid) {
		t.Fatal("valid declaration rejected")
	}
	for _, field := range []string{"request", "revision", "platform", "status", "url", "credentials", "scheme", "note", "url_size"} {
		value := valid
		switch field {
		case "request":
			value.RequestID = "../elsewhere"
		case "revision":
			value.Revision = -1
		case "platform":
			value.Platform = "unknown"
		case "status":
			value.Status = "auto_published"
		case "url":
			value.URL = "https://example.invalid/\nsecret"
		case "credentials":
			value.URL = "https://user:password@example.invalid/video"
		case "scheme":
			value.URL = "javascript:alert(1)"
		case "note":
			value.Note = strings.Repeat("字", 1001)
		case "url_size":
			value.URL = "https://example.invalid/" + strings.Repeat("x", 2000)
		}
		if validPublication(value) {
			t.Fatal("invalid declaration accepted", field)
		}
	}
}

// Reuse the real decoded MP4/JPEG/ZIP fixture from the delivery test. No network
// publication is performed, and the input is explicitly an operator declaration.
func verifyPublicationJournal(t *testing.T, e *Engine, root string, task Task, bundle DeliveryRecord) PublicationRecord {
	t.Helper()
	ctx := context.Background()
	value, err := e.Publications(ctx, task.ID, bundle.ID)
	if err != nil || value.Revision != 0 || len(value.Events) != 0 {
		t.Fatal("new journal", err, value)
	}
	update := PublicationUpdate{RequestID: "manual_fixture", Platform: "douyin", Status: "published", URL: "https://example.invalid/explicit-fixture", Note: "明确软件测试的操作者申报，未经平台核验"}
	value, err = e.RecordPublication(ctx, task.ID, bundle.ID, update)
	if err != nil || value.Revision != 1 || value.Events[0].OperatorID != "local-operator" || value.BundleSHA256 != bundle.SHA256 {
		t.Fatal("save declaration", err, value)
	}
	idempotent, err := e.RecordPublication(ctx, task.ID, bundle.ID, update)
	if err != nil || !reflect.DeepEqual(value, idempotent) {
		t.Fatal("lost-response retry duplicated event", err)
	}
	changed := update
	changed.Note = "different"
	if _, err = e.RecordPublication(ctx, task.ID, bundle.ID, changed); err == nil {
		t.Fatal("same request with new input accepted")
	}
	changed.RequestID = "stale_request"
	if _, err = e.RecordPublication(ctx, task.ID, bundle.ID, changed); err == nil {
		t.Fatal("stale revision accepted")
	}
	writer := e.write
	e.write = func(string, []byte) error { return os.ErrPermission }
	changed.Revision = 1
	changed.RequestID = "failed_save"
	if _, err = e.RecordPublication(ctx, task.ID, bundle.ID, changed); err == nil {
		t.Fatal("failed save reported success")
	}
	e.write = writer
	value, err = e.Publications(ctx, task.ID, bundle.ID)
	if err != nil || value.Revision != 1 {
		t.Fatal("failed save changed journal", err)
	}
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	if _, err = e.RecordPublication(cancelled, task.ID, bundle.ID, changed); err == nil {
		t.Fatal("cancelled save accepted")
	}
	var wg sync.WaitGroup
	results := make(chan error, 2)
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func(n int) {
			defer wg.Done()
			next := update
			next.Revision = 1
			next.RequestID = fmt.Sprintf("concurrent_%d", n)
			next.Platform = "bilibili"
			next.Status = "prepared"
			_, err := e.RecordPublication(ctx, task.ID, bundle.ID, next)
			results <- err
		}(i)
	}
	wg.Wait()
	close(results)
	success := 0
	for err := range results {
		if err == nil {
			success++
		} else {
			var detail *Error
			if !errors.As(err, &detail) || detail.Code != "workflow_conflict" {
				t.Fatal("unexpected concurrent error", err)
			}
		}
	}
	if success != 1 {
		t.Fatal("concurrent update was not serialized", success)
	}
	value, err = e.Publications(ctx, task.ID, bundle.ID)
	if err != nil || value.Revision != 2 {
		t.Fatal("concurrent journal", err, value)
	}
	file := filepath.Join(root, "production/publications", bundle.ID+".json")
	committed, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(file)
	if err != nil || (runtime.GOOS != "windows" && info.Mode().Perm() != 0600) {
		t.Fatal("journal permissions", err)
	}
	os.WriteFile(file, []byte("broken"), 0600)
	if _, err = e.Publications(ctx, task.ID, bundle.ID); err == nil {
		t.Fatal("broken journal accepted")
	}
	os.Remove(file)
	os.Symlink(filepath.Join(root, "production/deliveries", bundle.ID+".json"), file)
	if _, err = e.Publications(ctx, task.ID, bundle.ID); err == nil {
		t.Fatal("symlink journal accepted")
	}
	os.Remove(file)
	os.WriteFile(file, committed, 0600)
	for value.Revision < 64 {
		next := update
		next.Revision = value.Revision
		next.RequestID = fmt.Sprintf("bounded_%d", value.Revision)
		next.Status = "prepared"
		value, err = e.RecordPublication(ctx, task.ID, bundle.ID, next)
		if err != nil {
			t.Fatal(err)
		}
	}
	changed.RequestID = "over_limit"
	changed.Revision = 64
	if _, err = e.RecordPublication(ctx, task.ID, bundle.ID, changed); err == nil {
		t.Fatal("journal retention bound ignored")
	}
	before, _ := json.Marshal(value)
	after, err := e.Publications(ctx, task.ID, bundle.ID)
	encoded, _ := json.Marshal(after)
	if err != nil || string(before) != string(encoded) {
		t.Fatal("bound removed audit history", err)
	}
	return value
}
