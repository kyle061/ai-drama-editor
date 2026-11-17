package credentials

import (
	"bytes"
	"os"
	"path/filepath"
	"sync"
	"testing"
)

func TestEncryptedRestartDeleteTamperAndAtomicFailure(t *testing.T) {
	dir := t.TempDir()
	master := filepath.Join(t.TempDir(), "master")
	if err := os.WriteFile(master, bytes.Repeat([]byte{23}, 32), 0600); err != nil {
		t.Fatal(err)
	}
	v, err := Open(dir, master)
	if err != nil {
		t.Fatal(err)
	}
	if err = v.Set("openai", "explicit-test-secret"); err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(v.file)
	if bytes.Contains(raw, []byte("explicit-test-secret")) {
		t.Fatal("plaintext persisted")
	}
	v, err = Open(dir, master)
	if err != nil || v.Snapshot()["openai"] != "explicit-test-secret" {
		t.Fatal("restart lost credential", err)
	}
	original := v.file
	v.file = filepath.Join(dir, "absent", "failure")
	if v.Set("openai", "replacement") == nil || v.Snapshot()["openai"] != "explicit-test-secret" {
		t.Fatal("failed save changed live secret")
	}
	v.file = original
	if err = v.Set("openai", ""); err != nil {
		t.Fatal(err)
	}
	again, _ := Open(dir, master)
	if len(again.Snapshot()) != 0 {
		t.Fatal("deleted secret resurrected")
	}
	raw, _ = os.ReadFile(v.file)
	raw[len(raw)-3] ^= 1
	os.WriteFile(v.file, raw, 0600)
	if _, err = Open(dir, master); err == nil {
		t.Fatal("tampered vault accepted")
	}
}
func TestPermissionAndConcurrentSaves(t *testing.T) {
	dir := t.TempDir()
	master := filepath.Join(t.TempDir(), "master")
	os.WriteFile(master, bytes.Repeat([]byte{13}, 32), 0644)
	if _, err := Open(dir, master); err == nil {
		t.Fatal("public master accepted")
	}
	os.Chmod(master, 0600)
	v, err := Open(dir, master)
	if err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	for _, id := range []string{"openai", "anthropic", "gemini"} {
		wg.Add(1)
		go func(id string) {
			defer wg.Done()
			if err := v.Set(id, "explicit-test-"+id); err != nil {
				t.Error(err)
			}
		}(id)
	}
	wg.Wait()
	v, err = Open(dir, master)
	if err != nil || len(v.Snapshot()) != 3 {
		t.Fatal("concurrent secret lost", err)
	}
}
