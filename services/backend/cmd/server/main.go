package main

import (
	"auto-studio/backend/internal/credentials"
	"auto-studio/backend/internal/editor"
	"auto-studio/backend/internal/httpapi"
	"auto-studio/backend/internal/motion"
	"auto-studio/backend/internal/motionmcp"
	"auto-studio/backend/internal/settings"
	"auto-studio/backend/internal/trends"
	"auto-studio/backend/internal/workflow"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "--motion-mcp" {
		if err := motionmcp.Run(os.Args[2:], os.Stdin, os.Stdout); err != nil {
			slog.Error("ClipForge MCP stopped", "error", err)
			os.Exit(1)
		}
		return
	}
	addr := os.Getenv("AUTO_STUDIO_BACKEND_ADDR")
	if addr == "" {
		addr = "127.0.0.1:3792"
	}
	directory := os.Getenv("JINGXU_DATA_DIR")
	if directory == "" {
		directory = "workspace-data"
	}
	store, err := settings.Open(directory)
	if err != nil {
		slog.Error("settings unavailable", "error", err)
		os.Exit(1)
	}
	// The Go editor remains opt-in until every desktop editing route has
	// migrated. Never allow two editable authorities over one workspace.
	var projects *editor.Store
	if os.Getenv("AUTO_STUDIO_GO_EDITOR") == "1" {
		projects, err = editor.Open(directory)
		if err != nil {
			slog.Error("projects unavailable", "error", err)
			os.Exit(1)
		}
		defer projects.Close()
	}
	// Detached EDL rendering does not open a second writable project engine.
	renderer, err := editor.NewRenderer(directory)
	if err != nil {
		slog.Error("renderer unavailable", "error", err)
		os.Exit(1)
	}
	defer renderer.Close()
	workflows, workflowErr := workflow.Open(directory)
	if workflowErr != nil {
		// Damaged orchestration records must not disable the professional editor.
		slog.Error("workflow storage unavailable", "error", workflowErr)
	} else {
		defer workflows.Close()
	}
	token := os.Getenv("AUTO_STUDIO_BACKEND_TOKEN")
	trendStore, trendErr := trends.Open(directory, store)
	if trendErr != nil {
		slog.Error("trend storage unavailable")
	}
	var vault *credentials.Vault
	masterKey := os.Getenv("AUTO_STUDIO_CREDENTIAL_KEY")
	if masterKey != "" {
		vault, err = credentials.Open(directory, masterKey)
		if err != nil {
			slog.Error("credential storage unavailable")
		}
	}
	if token == "" {
		var secret [32]byte
		if _, err := rand.Read(secret[:]); err != nil {
			slog.Error("session unavailable")
			os.Exit(1)
		}
		token = hex.EncodeToString(secret[:])
	}
	listener, err := net.Listen("tcp", addr)
	if err != nil {
		slog.Error("listen failed", "error", err)
		os.Exit(1)
	}
	motionStore, motionErr := motion.Open(directory)
	if motionErr != nil {
		slog.Error("motion workspace storage unavailable", "error", motionErr)
	}
	server := &http.Server{Addr: addr, Handler: httpapi.New(httpapi.Options{Settings: store, Trends: trendStore, Editor: projects, Motion: motionStore, Renderer: renderer, Workflows: workflows, Credentials: vault, CredentialStorage: masterKey != "", Token: token}), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, WriteTimeout: 180 * time.Second}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go func() {
		<-ctx.Done()
		timeout, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = server.Shutdown(timeout)
	}()
	_ = json.NewEncoder(os.Stdout).Encode(map[string]string{"event": "ready", "url": "http://" + listener.Addr().String()})
	slog.Info("backend listening", "address", listener.Addr().String())
	if err := server.Serve(listener); err != nil && err != http.ErrServerClosed {
		slog.Error("backend failed", "error", err)
		os.Exit(1)
	}
}
