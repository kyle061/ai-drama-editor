package motionmcp

import (
	"auto-studio/backend/internal/motion"
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"path/filepath"
	"time"
)

const protocolVersion = "2025-11-25"

type rpcRequest struct {
	Version string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params"`
}

type rpcResponse struct {
	Version string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Result  any             `json:"result,omitempty"`
	Error   *rpcError       `json:"error,omitempty"`
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

type bridge struct {
	endpointFile string
	projectID    string
	grantID      string
	client       *http.Client
	initialized  bool
	ready        bool
}

func Run(args []string, input io.Reader, output io.Writer) error {
	if len(args) != 3 || !filepath.IsAbs(args[0]) {
		return errors.New("use the MCP configuration copied from ClipForge")
	}
	b := bridge{
		endpointFile: args[0], projectID: args[1], grantID: args[2],
		client: &http.Client{
			Transport: &http.Transport{},
			Timeout:   40 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
	}
	defer b.client.CloseIdleConnections()
	lines := bufio.NewScanner(input)
	lines.Buffer(make([]byte, 4096), 1024*1024)
	writer := json.NewEncoder(output)
	for lines.Scan() {
		line := bytes.TrimSpace(lines.Bytes())
		if len(line) == 0 {
			continue
		}
		reply := rpcResponse{Version: "2.0"}
		var request rpcRequest
		switch {
		case !json.Valid(line):
			reply.Error = &rpcError{-32700, "Parse error"}
		case json.Unmarshal(line, &request) != nil || request.Version != "2.0" || request.Method == "":
			reply.Error = &rpcError{-32600, "Invalid request"}
		default:
			if request.ID == nil {
				if b.initialized && request.Method == "notifications/initialized" {
					b.ready = true
				}
				continue
			}
			reply.ID = request.ID
			reply.Result, reply.Error = b.handle(request)
		}
		if err := writer.Encode(reply); err != nil {
			return err
		}
	}
	return lines.Err()
}

func (b *bridge) handle(request rpcRequest) (any, *rpcError) {
	switch request.Method {
	case "initialize":
		var params struct {
			ProtocolVersion string `json:"protocolVersion"`
		}
		if json.Unmarshal(request.Params, &params) != nil || params.ProtocolVersion == "" || b.initialized {
			return nil, &rpcError{-32602, "Invalid initialization"}
		}
		version := protocolVersion
		switch params.ProtocolVersion {
		case "2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05":
			version = params.ProtocolVersion
		}
		b.initialized = true
		return map[string]any{
			"protocolVersion": version,
			"serverInfo":      map[string]string{"name": "ClipForge", "version": "1.0.0"},
			"capabilities":    map[string]any{"tools": struct{}{}},
			"instructions":    "Open the authorized ClipForge project. Read context first. Edits that pass validation are saved automatically and can be undone in ClipForge.",
		}, nil
	case "ping":
		return struct{}{}, nil
	}
	if !b.ready {
		return nil, &rpcError{-32002, "Server has not been initialized"}
	}
	switch request.Method {
	case "tools/list":
		data, err := b.request("tools", nil)
		if err != nil {
			return nil, &rpcError{-32000, err.Error()}
		}
		return data, nil
	case "tools/call":
		var params struct {
			Name      string          `json:"name"`
			Arguments json.RawMessage `json:"arguments,omitempty"`
		}
		if json.Unmarshal(request.Params, &params) != nil || params.Name == "" {
			return nil, &rpcError{-32602, "Invalid tool arguments"}
		}
		data, err := b.request(params.Name, params.Arguments)
		content := string(data)
		if err != nil {
			content = err.Error()
		}
		return map[string]any{
			"content": []map[string]string{{"type": "text", "text": content}},
			"isError": err != nil,
		}, nil
	default:
		return nil, &rpcError{-32601, "Method not found"}
	}
}

func (b *bridge) request(action string, arguments json.RawMessage) (json.RawMessage, error) {
	endpoint, err := motion.ReadAssistantEndpoint(b.endpointFile)
	if err != nil {
		return nil, errors.New("打开 ClipForge 桌面应用并检查助手配置")
	}
	payload, err := json.Marshal(map[string]any{
		"action": action, "projectId": b.projectID, "grantId": b.grantID, "arguments": arguments,
	})
	if err != nil {
		return nil, errors.New("工具参数无效")
	}
	request, err := http.NewRequest(http.MethodPost, endpoint.URL, bytes.NewReader(payload))
	if err != nil {
		return nil, errors.New("无法连接 ClipForge")
	}
	request.Header.Set("Authorization", "Bearer "+endpoint.Token)
	request.Header.Set("Content-Type", "application/json")
	response, err := b.client.Do(request)
	if err != nil {
		return nil, errors.New("无法连接 ClipForge，请确认应用已打开并核对当前时间线")
	}
	defer response.Body.Close()
	data, err := io.ReadAll(io.LimitReader(response.Body, 4*1024*1024+1))
	if err != nil || len(data) > 4*1024*1024 || !json.Valid(data) {
		return nil, errors.New("ClipForge 响应无效，请核对当前时间线")
	}
	if response.StatusCode != http.StatusOK {
		var failure struct {
			Error string `json:"error"`
		}
		if json.Unmarshal(data, &failure) == nil && failure.Error != "" {
			return nil, errors.New(failure.Error)
		}
		return nil, errors.New("ClipForge 拒绝了该请求")
	}
	return json.RawMessage(data), nil
}
