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
		gateway, err = accessgateway.NewWithCredential(origin, upstream, os.Getenv("AUTO_STUDIO_ACCESS_USER"), passwordVerifier())
	case "anonymous":
		gateway, err = accessgateway.NewAnonymous(origin, upstream)
	default:
		log.Fatal("invalid AUTO_STUDIO_ACCESS_MODE")
	}
	if err != nil {
		log.Fatal(err)
	}
	if totpSecret := os.Getenv("AUTO_STUDIO_ACCESS_TOTP_SECRET"); totpSecret != "" {
		if err := gateway.SetTOTPSecret(totpSecret); err != nil {
			log.Fatalf("invalid AUTO_STUDIO_ACCESS_TOTP_SECRET: %v", err)
		}
		log.Print("access gateway: TOTP 2FA enabled")
	}
	server := &http.Server{
		Addr:              ":443",
		Handler:           gateway,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
		// WriteTimeout is intentionally unset: proxied render and transcription
		// requests stream for longer than any safe fixed deadline.
		IdleTimeout:    120 * time.Second,
		MaxHeaderBytes: 32768,
		TLSConfig:      &tls.Config{MinVersion: tls.VersionTLS12},
	}
	log.Fatal(server.ListenAndServeTLS(os.Getenv("AUTO_STUDIO_TLS_CERT"), os.Getenv("AUTO_STUDIO_TLS_KEY")))
}

// passwordVerifier prefers the PBKDF2 verifier and falls back to the legacy
// unsalted SHA-256 digest so existing deployments keep logging in until the
// password is rotated.
func passwordVerifier() string {
	if encoded := os.Getenv("AUTO_STUDIO_ACCESS_PASSWORD_PBKDF2"); encoded != "" {
		return encoded
	}
	if encoded := os.Getenv("AUTO_STUDIO_ACCESS_PASSWORD_SHA256"); encoded != "" {
		log.Print("access gateway: AUTO_STUDIO_ACCESS_PASSWORD_SHA256 is deprecated and stored without a salt; rotate to AUTO_STUDIO_ACCESS_PASSWORD_PBKDF2")
		return encoded
	}
	return ""
}
