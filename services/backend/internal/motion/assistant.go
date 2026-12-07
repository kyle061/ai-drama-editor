package motion

import (
	"encoding/json"
	"errors"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

var (
	assistantProjectID = regexp.MustCompile("^[A-Za-z0-9_-]{1,100}$")
	assistantSecret    = regexp.MustCompile("^[a-f0-9]{64}$")
	assistantGrantID   = regexp.MustCompile("^[a-f0-9]{32}$")
	assistantPort      = regexp.MustCompile("^[0-9]{1,5}$")
)

type AssistantEndpoint struct {
	URL   string `json:"url"`
	Token string `json:"token"`
}

func (e AssistantEndpoint) Valid() bool {
	u, err := url.Parse(e.URL)
	return err == nil && u.Scheme == "http" && u.Hostname() == "127.0.0.1" &&
		assistantPort.MatchString(u.Port()) && u.Path == "/internal/motion-assistant" &&
		u.User == nil && u.RawQuery == "" && u.Fragment == "" && u.String() == e.URL &&
		assistantSecret.MatchString(e.Token)
}

type AssistantGrant struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type AssistantConfig struct {
	Grant      *AssistantGrant `json:"grant"`
	BackupName string          `json:"backupName,omitempty"`
}

func (s *Store) ConfigureAssistantEndpoint(endpoint AssistantEndpoint) (string, error) {
	if !endpoint.Valid() {
		return "", errors.New("外部助手服务地址无效")
	}
	dir := filepath.Join(s.baseDir, "assistant-mcp")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	file := filepath.Join(dir, "endpoint.json")
	data, err := json.Marshal(endpoint)
	if err != nil {
		return "", err
	}
	tmp, err := os.CreateTemp(dir, ".endpoint-*.tmp")
	if err != nil {
		return "", err
	}
	defer os.Remove(tmp.Name())
	_, writeErr := tmp.Write(data)
	if err := errors.Join(writeErr, tmp.Close()); err != nil {
		return "", err
	}
	return file, os.Rename(tmp.Name(), file)
}

func ReadAssistantEndpoint(file string) (AssistantEndpoint, error) {
	f, err := os.Open(file)
	if err != nil {
		return AssistantEndpoint{}, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, 2049))
	var endpoint AssistantEndpoint
	if err != nil || len(data) > 2048 || json.Unmarshal(data, &endpoint) != nil || !endpoint.Valid() {
		return AssistantEndpoint{}, errors.New("外部助手连接配置无效")
	}
	return endpoint, nil
}

func validAssistantName(name string) bool {
	return name != "" && utf8.RuneCountInString(name) <= 48 && !strings.ContainsFunc(name, unicode.IsControl)
}

func (s *Store) EditAssistantConfig(projectID, action, name string) (AssistantConfig, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !assistantProjectID.MatchString(projectID) || s.readIndexLocked().ActiveProjectID != projectID {
		return AssistantConfig{}, errors.New("工程已切换，请在当前工程中重新设置外部助手")
	}
	file := filepath.Join(s.baseDir, "assistant-mcp", "grants", projectID+".json")
	var config AssistantConfig
	if data, err := os.ReadFile(file); err == nil {
		if err := json.Unmarshal(data, &config); err != nil {
			return AssistantConfig{}, errors.New("外部助手授权记录无法读取")
		}
	} else if !os.IsNotExist(err) {
		return AssistantConfig{}, err
	}
	switch action {
	case "view":
		return config, nil
	case "authorize":
		name = strings.TrimSpace(name)
		if !validAssistantName(name) {
			return AssistantConfig{}, errors.New("请输入 1–48 字的助手名称")
		}
		if config.Grant != nil && config.Grant.Name == name {
			return config, nil
		}
		if config.Grant != nil {
			config.BackupName = config.Grant.Name
		}
		config.Grant = &AssistantGrant{ID: randomHex(16), Name: name}
	case "revoke":
		if config.Grant == nil {
			return config, nil
		}
		config.BackupName = config.Grant.Name
		config.Grant = nil
	case "restore":
		if !validAssistantName(config.BackupName) {
			return AssistantConfig{}, errors.New("当前没有可恢复的助手配置")
		}
		name = config.BackupName
		config.BackupName = ""
		if config.Grant != nil {
			config.BackupName = config.Grant.Name
		}
		config.Grant = &AssistantGrant{ID: randomHex(16), Name: name}
	default:
		return AssistantConfig{}, errors.New("外部助手操作无效")
	}
	data, err := json.Marshal(config)
	if err != nil {
		return AssistantConfig{}, err
	}
	return config, writeFileAtomic(file, append(data, '\n'))
}

func (s *Store) AuthorizeAssistant(projectID, grantID string) (*AssistantGrant, error) {
	config, err := s.EditAssistantConfig(projectID, "view", "")
	if err != nil || config.Grant == nil || !assistantGrantID.MatchString(grantID) ||
		config.Grant.ID != grantID {
		return nil, errors.New("助手尚未获得当前工程授权，或授权已撤销")
	}
	return config.Grant, nil
}
