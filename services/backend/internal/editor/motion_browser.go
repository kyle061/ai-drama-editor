package editor

import (
	"bufio"
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

type motionBrowser struct {
	command *exec.Cmd
	input   *os.File
	output  *bufio.Reader
	reader  *os.File
	seq     int
	session string
}

func launchMotionBrowser(ctx context.Context, dir, page string) (*motionBrowser, error) {
	binary := os.Getenv("AUTO_STUDIO_CHROMIUM")
	if binary == "" {
		for _, name := range []string{"chromium", "chromium-browser", "google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"} {
			if file, err := exec.LookPath(name); err == nil {
				binary = file
				break
			}
		}
	}
	if binary == "" {
		return nil, errors.New("网页渲染服务缺少 Chromium，请联系管理员配置")
	}

	childInput, input, err := os.Pipe()
	if err != nil {
		return nil, err
	}
	defer childInput.Close()
	reader, childOutput, err := os.Pipe()
	if err != nil {
		input.Close()
		return nil, err
	}
	defer childOutput.Close()
	command := exec.CommandContext(ctx, binary, "--headless", "--remote-debugging-pipe",
		"--user-data-dir="+filepath.Join(dir, "profile"), "--no-first-run", "--disable-dev-shm-usage",
		"--disable-background-networking", "--disable-component-update", "--disable-extensions",
		"--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows",
		"--no-proxy-server", "--password-store=basic", "--use-mock-keychain", page)
	command.ExtraFiles = []*os.File{childInput, childOutput}
	// Use a separate profile and omit the editor's credentials and configuration.
	for _, key := range []string{"PATH", "LANG", "LC_ALL", "FONTCONFIG_PATH", "DYLD_LIBRARY_PATH"} {
		if value, ok := os.LookupEnv(key); ok {
			command.Env = append(command.Env, key+"="+value)
		}
	}
	command.Env = append(command.Env, "HOME="+dir, "XDG_RUNTIME_DIR="+dir)
	if err := command.Start(); err != nil {
		input.Close()
		reader.Close()
		return nil, errors.New("无法启动网页渲染器 Chromium")
	}
	return &motionBrowser{command: command, input: input, output: bufio.NewReader(reader), reader: reader}, nil
}

func (b *motionBrowser) close() {
	b.input.Close()
	b.reader.Close()
	_ = b.command.Process.Kill()
	_ = b.command.Wait()
}

func (b *motionBrowser) call(method string, params any, result any) error {
	b.seq++
	if err := b.reader.SetReadDeadline(time.Now().Add(15 * time.Second)); err != nil {
		return fmt.Errorf("Chromium 通信超时设置失败: %w", err)
	}
	if err := b.input.SetWriteDeadline(time.Now().Add(15 * time.Second)); err != nil {
		return fmt.Errorf("Chromium 通信超时设置失败: %w", err)
	}
	request, err := json.Marshal(struct {
		ID      int    `json:"id"`
		Session string `json:"sessionId,omitempty"`
		Method  string `json:"method"`
		Params  any    `json:"params"`
	}{b.seq, b.session, method, params})
	if err != nil {
		return err
	}
	if _, err = b.input.Write(append(request, 0)); err != nil {
		return err
	}
	for {
		line, err := b.output.ReadBytes(0)
		if err != nil {
			return fmt.Errorf("Chromium %s: %w", method, err)
		}
		var response struct {
			ID     int             `json:"id"`
			Error  json.RawMessage `json:"error"`
			Result json.RawMessage `json:"result"`
		}
		if err = json.Unmarshal(line[:len(line)-1], &response); err != nil {
			return err
		}
		if response.ID != b.seq {
			continue
		}
		if len(response.Error) > 0 {
			return fmt.Errorf("Chromium %s: %s", method, response.Error)
		}
		if result == nil {
			return nil
		}
		return json.Unmarshal(response.Result, result)
	}
}

func (b *motionBrowser) evaluate(expression string) error {
	var result struct {
		Exception struct {
			Text      string `json:"text"`
			Exception struct {
				Value string `json:"description"`
			} `json:"exception"`
		} `json:"exceptionDetails"`
	}
	err := b.call("Runtime.evaluate", map[string]any{
		"expression": expression, "awaitPromise": true, "returnByValue": true,
	}, &result)
	if result.Exception.Text != "" {
		return fmt.Errorf("渲染画面失败: %s", result.Exception.Exception.Value)
	}
	return err
}

func (b *motionBrowser) mount(input BrowserMotionExport) error {
	var targets struct {
		TargetInfos []struct {
			TargetID string
			Type     string
		}
	}
	if err := b.call("Target.getTargets", struct{}{}, &targets); err != nil {
		return err
	}
	target := ""
	for _, info := range targets.TargetInfos {
		if info.Type == "page" {
			target = info.TargetID
			break
		}
	}
	if target == "" {
		return errors.New("网页渲染标签页未启动")
	}
	var attachment struct{ SessionID string }
	if err := b.call("Target.attachToTarget", map[string]any{"targetId": target, "flatten": true}, &attachment); err != nil {
		return err
	}
	b.session = attachment.SessionID
	if err := b.call("Emulation.setDeviceMetricsOverride", map[string]any{
		"width": input.Width, "height": input.Height, "deviceScaleFactor": 1, "mobile": false,
	}, nil); err != nil {
		return err
	}
	// Await the destination document. An evaluation during navigation can lose its
	// execution context, so only retry readiness checks before injecting data.
	for deadline := time.Now().Add(12 * time.Second); ; {
		err := b.evaluate("new Promise((resolve,reject)=>{" +
			"const deadline=Date.now()+750; const check=()=>{if(window.__setMotionSnapshot)resolve();" +
			"else if(Date.now()>deadline)reject(new Error('舞台加载中'));else setTimeout(check,25)};check()})")
		if err == nil {
			break
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("网页渲染舞台加载失败: %w", err)
		}
		time.Sleep(50 * time.Millisecond)
	}
	return b.evaluate("window.__setMotionSnapshot(" + string(input.Snapshot) + ", false).then(()=>new Promise((resolve,reject)=>{" +
		"const deadline=Date.now()+8000; const ready=()=>{if(document.querySelector('[data-motion-stage]'))" +
		"Promise.all([document.fonts.ready,...Array.from(document.images,img=>img.decode())]).then(resolve,reject);" +
		"else if(Date.now()>deadline)reject(new Error('舞台初始化超时'));else requestAnimationFrame(ready)};ready() }))")
}

func (b *motionBrowser) frame(time float64, writer io.Writer) error {
	if err := b.evaluate("window.__prepareMotionFrame(" + strconv.FormatFloat(time, 'f', 9, 64) +
		", false).then(()=>Promise.all(Array.from(document.images,img=>img.decode())))"); err != nil {
		return err
	}
	var screenshot struct{ Data string }
	if err := b.call("Page.captureScreenshot", map[string]any{"format": "png", "fromSurface": true}, &screenshot); err != nil {
		return err
	}
	_, err := io.Copy(writer, base64.NewDecoder(base64.StdEncoding, strings.NewReader(screenshot.Data)))
	return err
}

func serveMotionRender(input BrowserMotionExport) (string, string, func(), error) {
	key := make([]byte, 24)
	if _, err := rand.Read(key); err != nil {
		return "", "", nil, err
	}
	nonce := hex.EncodeToString(key)
	matches := func(key string) bool { return subtle.ConstantTimeCompare([]byte(nonce), []byte(key)) == 1 }
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return "", "", nil, err
	}
	url := "http://" + listener.Addr().String()
	server := &http.Server{ReadHeaderTimeout: 5 * time.Second, Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != listener.Addr().String() || (r.Method != "GET" && r.Method != "HEAD") {
			http.NotFound(w, r)
			return
		}
		if r.URL.Path == "/" && matches(r.URL.Query().Get("renderKey")) {
			http.SetCookie(w, &http.Cookie{Name: "clipforge-render", Value: nonce, HttpOnly: true, SameSite: http.SameSiteStrictMode, Path: "/"})
		} else if cookie, err := r.Cookie("clipforge-render"); err != nil || !matches(cookie.Value) {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "+
			"font-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'none'; base-uri 'none'; frame-ancestors 'none'")
		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		switch {
		case r.URL.Path == "/":
			http.ServeFile(w, r, filepath.Join(input.UIDir, "index.html"))
		case r.URL.Path == "/favicon.svg" || (strings.HasPrefix(r.URL.Path, "/assets/") &&
			filepath.ToSlash(filepath.Clean(r.URL.Path)) == r.URL.Path):
			http.ServeFile(w, r, filepath.Join(input.UIDir, r.URL.Path))
		default:
			file, ok := input.Media[r.URL.Path]
			if !ok {
				http.NotFound(w, r)
				return
			}
			http.ServeFile(w, r, file)
		}
	})}
	go func() { _ = server.Serve(listener) }()
	return url, nonce, func() { _ = server.Close() }, nil
}
