package settings

import (
	"encoding/json"
	"errors"
	"reflect"
	"testing"
)

func TestTrendSettingsSeparateFromModelSettings(t *testing.T) {
	store, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	before := store.Snapshot()
	saved, err := store.UpdateTrendSources(0, []TrendSource{{ID: "rss", Type: "rss", Name: "Explicit source", Enabled: true, URL: "https://example.com/feed"}})
	if err != nil {
		t.Fatal(err)
	}
	incoming, _ := json.Marshal(before)
	if _, err = store.Update(incoming); err != nil {
		t.Fatal(err)
	}
	after := store.Snapshot()
	current, _ := store.TrendConfig()
	if current.Revision != saved.Revision || len(current.Sources) != 1 || !reflect.DeepEqual(before.Providers, after.Providers) || !reflect.DeepEqual(before.DataScope, after.DataScope) || !reflect.DeepEqual(before.Assignments, after.Assignments) || before.BudgetSpent != after.BudgetSpent || before.BudgetLimit != after.BudgetLimit {
		t.Fatal("model or source settings overwritten")
	}
	store.write = func(string, []byte) error { return errors.New("explicit failure") }
	if _, err = store.UpdateTrendSources(current.Revision, nil); err == nil {
		t.Fatal("write failure hidden")
	}
	unchanged, _ := store.TrendConfig()
	if !reflect.DeepEqual(current, unchanged) {
		t.Fatal("failed config write published")
	}
}
