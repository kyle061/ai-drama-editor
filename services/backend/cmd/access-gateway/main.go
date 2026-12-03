package main

import (
	"auto-studio/backend/internal/accessgateway"
	"crypto/tls"
	"log"
	"net/http"
	"os"
	"time"
)

func main() {
	const upstream = "http://127.0.0.1:3789"
	origin := os.Getenv("AUTO_STUDIO_PUBLIC_ORIGIN")
	var gateway *accessgateway.Gateway
	var err error
	switch os.Getenv("AUTO_STUDIO_ACCESS_MODE") {
	case "", "password":
		gateway, err = accessgateway.New(origin, upstream, os.Getenv("AUTO_STUDIO_ACCESS_USER"), os.Getenv("AUTO_STUDIO_ACCESS_PASSWORD_SHA256"))
	case "anonymous":
		gateway, err = accessgateway.NewAnonymous(origin, upstream)
	default:
		log.Fatal("invalid AUTO_STUDIO_ACCESS_MODE")
	}
	if err != nil {
		log.Fatal(err)
	}
	server := &http.Server{Addr: ":443", Handler: gateway, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 120 * time.Second, MaxHeaderBytes: 32768, TLSConfig: &tls.Config{MinVersion: tls.VersionTLS12}}
	log.Fatal(server.ListenAndServeTLS(os.Getenv("AUTO_STUDIO_TLS_CERT"), os.Getenv("AUTO_STUDIO_TLS_KEY")))
}
