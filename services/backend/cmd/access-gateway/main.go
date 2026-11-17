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
	gateway, err := accessgateway.New(os.Getenv("AUTO_STUDIO_PUBLIC_ORIGIN"), "http://127.0.0.1:3789", os.Getenv("AUTO_STUDIO_ACCESS_USER"), os.Getenv("AUTO_STUDIO_ACCESS_PASSWORD_SHA256"))
	if err != nil {
		log.Fatal(err)
	}
	server := &http.Server{Addr: ":443", Handler: gateway, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 120 * time.Second, MaxHeaderBytes: 32768, TLSConfig: &tls.Config{MinVersion: tls.VersionTLS12}}
	log.Fatal(server.ListenAndServeTLS(os.Getenv("AUTO_STUDIO_TLS_CERT"), os.Getenv("AUTO_STUDIO_TLS_KEY")))
}
