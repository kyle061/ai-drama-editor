package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"music-aggregator/internal/aggregator"
	"music-aggregator/internal/server"
	"music-aggregator/internal/source"
)

func main() {
	addr := flag.String("addr", "127.0.0.1:3798", "Loopback-only listen address (must be 127.0.0.1)")
	cacheTTL := flag.Duration("cache-ttl", 5*time.Minute, "Search cache TTL")
	maxConcurrent := flag.Int("max-concurrent", 8, "Max concurrent upstream calls")
	enableSelfHosted := flag.Bool("enable-selfhosted", false, "Enable optional self-hosted Level-D source (default false)")
	selfHostedAck := flag.Bool("selfhosted-risk-ack", false, "Explicitly acknowledge self-hosted copyright risk")
	selfHostedURL := flag.String("selfhosted-url", "", "Optional local self-hosted music proxy base URL")
	flag.Parse()

	host, _, err := net.SplitHostPort(*addr)
	if err != nil || (host != "127.0.0.1" && strings.ToLower(host) != "localhost") {
		log.Fatalf("refusing to bind non-loopback address %q: music-aggregator must listen on 127.0.0.1 only", *addr)
	}

	httpClient := source.NewDefaultHTTPClient()
	sources := []source.Source{
		source.NewAudiusSource(httpClient),
		source.NewCCMixter(httpClient),
		source.NewArchive(httpClient),
		source.NewDeezerSource(httpClient),
		source.NewITunesSource(httpClient),
		source.NewSelfHosted(*selfHostedURL, *enableSelfHosted, *selfHostedAck, httpClient),
	}

	agg := aggregator.New(aggregator.Config{
		Sources:       sources,
		Lyrics:        source.NewLRCLIB(httpClient),
		CacheTTL:      *cacheTTL,
		MaxConcurrent: *maxConcurrent,
		SourceTimeout: source.DefaultSourceTimeout,
	})

	srv := &http.Server{
		Handler:           server.New(agg),
		ReadHeaderTimeout: 5 * time.Second,
	}

	ln, err := net.Listen("tcp", *addr)
	if err != nil {
		log.Fatalf("listen %s: %v", *addr, err)
	}
	fmt.Printf("music-aggregator listening on http://%s\n", ln.Addr().String())

	go func() {
		if err := srv.Serve(ln); err != nil && err != http.ErrServerClosed {
			log.Fatalf("http serve: %v", err)
		}
	}()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
	<-sigCh

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = srv.Shutdown(ctx)
}
