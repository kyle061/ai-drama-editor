// Package credentials persists hosted-service secrets independently of projects.
package credentials

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sync"
)

type Vault struct {
	mu   sync.Mutex
	file string
	aead cipher.AEAD
	keys map[string]string
}
type envelope struct {
	Version    int    `json:"version"`
	Nonce      []byte `json:"nonce"`
	Ciphertext []byte `json:"ciphertext"`
}

var providerID = regexp.MustCompile(`^[a-z0-9_-]{1,100}$`)
var aad = []byte("AI Auto Studio hosted credentials v1")

func Open(workspace, keyFile string) (*Vault, error) {
	workspace, err := filepath.EvalSymlinks(workspace)
	if err != nil {
		return nil, err
	}
	info, err := os.Lstat(keyFile)
	if err != nil || !info.Mode().IsRegular() || info.Size() != 32 || info.Mode().Perm()&0027 != 0 {
		return nil, errors.New("凭据主密钥不可用或权限不安全")
	}
	key, err := os.ReadFile(keyFile)
	if err != nil || len(key) != 32 {
		return nil, errors.New("凭据主密钥无效")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	dir := filepath.Join(workspace, "secrets")
	if err = os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	real, err := filepath.EvalSymlinks(dir)
	abs, _ := filepath.Abs(dir)
	if err != nil || real != abs {
		return nil, errors.New("凭据目录不能是符号链接")
	}
	v := &Vault{file: filepath.Join(dir, "providers.enc.json"), aead: aead, keys: map[string]string{}}
	info, err = os.Lstat(v.file)
	if os.IsNotExist(err) {
		return v, nil
	}
	if err != nil || !info.Mode().IsRegular() || info.Size() > 1<<20 || info.Mode().Perm()&0077 != 0 {
		return nil, errors.New("凭据文件无效或权限不安全")
	}
	data, err := os.ReadFile(v.file)
	if err != nil {
		return nil, err
	}
	var env envelope
	if json.Unmarshal(data, &env) != nil || env.Version != 1 || len(env.Nonce) != aead.NonceSize() {
		return nil, errors.New("凭据文件格式无效")
	}
	plain, err := aead.Open(nil, env.Nonce, env.Ciphertext, aad)
	if err != nil {
		return nil, errors.New("凭据无法解密，请恢复匹配的主密钥与凭据备份")
	}
	if json.Unmarshal(plain, &v.keys) != nil || v.keys == nil {
		return nil, errors.New("凭据内容无效")
	}
	for id, key := range v.keys {
		if !providerID.MatchString(id) || len(key) > 4000 {
			return nil, errors.New("凭据内容无效")
		}
	}
	return v, nil
}
func (v *Vault) Snapshot() map[string]string {
	v.mu.Lock()
	defer v.mu.Unlock()
	out := map[string]string{}
	for k, s := range v.keys {
		out[k] = s
	}
	return out
}
func (v *Vault) Set(id, key string) error {
	if !providerID.MatchString(id) || len(key) > 4000 {
		return errors.New("无效服务凭据")
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	next := map[string]string{}
	for k, s := range v.keys {
		next[k] = s
	}
	if key == "" {
		delete(next, id)
	} else {
		next[id] = key
	}
	plain, err := json.Marshal(next)
	if err != nil {
		return err
	}
	nonce := make([]byte, v.aead.NonceSize())
	if _, err = io.ReadFull(rand.Reader, nonce); err != nil {
		return err
	}
	data, err := json.Marshal(envelope{1, nonce, v.aead.Seal(nil, nonce, plain, aad)})
	if err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(v.file), ".credentials-*.tmp")
	if err != nil {
		return errors.New("凭据保存失败，原凭据保持不变")
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(data); err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err == nil {
		err = closeErr
	}
	if err == nil {
		err = os.Rename(f.Name(), v.file)
	}
	if err != nil {
		return errors.New("凭据保存失败，原凭据保持不变")
	}
	v.keys = next
	return nil
}
