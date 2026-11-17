package settings

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func encoded(t *testing.T, s Settings) []byte {
	t.Helper()
	data, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func TestLegacyAndProviderIsolation(t *testing.T) {
	s := Default().DataScope
	s.AuthorizedProviderIDs = []string{"openai"}
	s.AllowAudio = true
	if s.Permissions("openai") != (Grant{Text: true, Audio: true}) || s.Permissions("compatible") != (Grant{}) {
		t.Fatal("legacy scope changed")
	}
	s.ProviderPermissions = map[string]Grant{"openai": {Text: true}, "compatible": {Audio: true}}
	s = normalize(s)
	if s.Permissions("openai").Audio || s.Permissions("compatible").Text || s.Permissions("gemini") != (Grant{}) {
		t.Fatal("provider grant leaked")
	}
	legacy := s
	legacy.ProviderPermissions = nil
	next := merge(s, legacy, Default().Providers)
	if next.Permissions("openai").Audio || next.Permissions("compatible").Text {
		t.Fatal("old client widened a grant")
	}
	legacy.AuthorizedProviderIDs = []string{}
	next = merge(s, legacy, Default().Providers)
	if next.Permissions("openai") != (Grant{}) {
		t.Fatal("old client could not revoke")
	}
}

func TestEmptyMapRemainsExplicitAcrossDiskRoundtrip(t *testing.T) {
	directory := t.TempDir()
	store, err := Open(directory)
	if err != nil {
		t.Fatal(err)
	}
	next := store.Snapshot()
	next.DataScope.ProviderPermissions = map[string]Grant{}
	next.DataScope.AuthorizedProviderIDs = []string{"openai"}
	if _, err = store.Update(encoded(t, next)); err != nil {
		t.Fatal(err)
	}
	reopened, err := Open(directory)
	if err != nil {
		t.Fatal(err)
	}
	if reopened.Snapshot().DataScope.ProviderPermissions == nil || reopened.Snapshot().DataScope.Permissions("openai") != (Grant{}) {
		t.Fatal("empty map fell back to global flags")
	}
	stat, err := os.Stat(filepath.Join(directory, "settings.json"))
	if err != nil {
		t.Fatal(err)
	}
	if stat.Mode().Perm() != 0600 {
		t.Fatal("settings permissions too broad")
	}
}

func TestSaveBeforePublishAndRejectInvalidGrant(t *testing.T) {
	directory := t.TempDir()
	store, err := Open(directory)
	if err != nil {
		t.Fatal(err)
	}
	next := store.Snapshot()
	next.DataScope.ProviderPermissions = map[string]Grant{"openai": {Audio: true}, "compatible": {Text: true}}
	if _, err = store.Update(encoded(t, next)); err != nil {
		t.Fatal(err)
	}
	disk, err := os.ReadFile(store.file)
	if err != nil {
		t.Fatal(err)
	}
	next.DataScope.ProviderPermissions["openai"] = Grant{Audio: true, Text: true}
	store.write = func(string, []byte) error { return errors.New("test disk full") }
	if _, err = store.Update(encoded(t, next)); err == nil {
		t.Fatal("save failure accepted")
	}
	if store.Snapshot().DataScope.Permissions("openai").Text {
		t.Fatal("unsaved grant published")
	}
	after, _ := os.ReadFile(store.file)
	if !reflect.DeepEqual(disk, after) {
		t.Fatal("failed write changed disk")
	}
	store.write = atomicWrite
	next.DataScope.ProviderPermissions["unknown"] = Grant{Frames: true}
	if _, err = store.Update(encoded(t, next)); err == nil {
		t.Fatal("unregistered provider accepted")
	}
	var body map[string]any
	if err = json.Unmarshal(encoded(t, next), &body); err != nil {
		t.Fatal(err)
	}
	delete(body["dataScope"].(map[string]any), "allowText")
	invalid, _ := json.Marshal(body)
	if _, err = store.Update(invalid); err == nil {
		t.Fatal("incomplete scope accepted")
	}
}

func TestSnapshotDoesNotAllowMutationAndUsageCannotBeOverwritten(t *testing.T) {
	store, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	store.value.BudgetSpent = 12.5
	copy := store.Snapshot()
	copy.Providers[0].Name = "mutated"
	copy.BudgetSpent = 0
	if store.Snapshot().Providers[0].Name == "mutated" {
		t.Fatal("snapshot escaped")
	}
	saved, err := store.Update(encoded(t, copy))
	if err != nil {
		t.Fatal(err)
	}
	if saved.BudgetSpent != 12.5 {
		t.Fatal("client rewrote usage")
	}
}

func TestGrantRequiresCompleteBooleans(t *testing.T) {
	for _, data := range []string{`{"text":true}`, `{"text":true,"audio":false,"frames":false,"video":null}`, `{"text":true,"audio":false,"frames":false,"video":false,"other":true}`} {
		var grant Grant
		if json.Unmarshal([]byte(data), &grant) == nil {
			t.Fatalf("accepted invalid grant: %s", data)
		}
	}
}
