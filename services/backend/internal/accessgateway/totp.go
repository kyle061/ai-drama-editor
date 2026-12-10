package accessgateway

import (
	"crypto/hmac"
	"crypto/sha1"
	"encoding/base32"
	"encoding/binary"
	"fmt"
	"strings"
	"sync"
	"time"
)

const (
	totpPeriodSec = 30
	totpDigits    = 6
)

// parseTOTPSecret decodes an RFC 4648 Base32 secret (ignoring spaces/hyphens and optional padding)
// and enforces a minimum 16-byte (128-bit) key length.
func parseTOTPSecret(raw string) ([]byte, error) {
	clean := strings.ToUpper(strings.TrimSpace(raw))
	clean = strings.ReplaceAll(clean, " ", "")
	clean = strings.ReplaceAll(clean, "-", "")
	clean = strings.TrimRight(clean, "=")
	if clean == "" {
		return nil, fmt.Errorf("empty TOTP secret")
	}
	secret, err := base32.StdEncoding.WithPadding(base32.NoPadding).DecodeString(clean)
	if err != nil || len(secret) < 16 {
		return nil, fmt.Errorf("invalid Base32 TOTP secret (need at least 16 decoded bytes)")
	}
	return secret, nil
}

// totpCodeAt computes the 6-digit RFC 6238 TOTP code for the given counter step.
func totpCodeAt(secret []byte, step int64) string {
	var buf [8]byte
	binary.BigEndian.PutUint64(buf[:], uint64(step))
	mac := hmac.New(sha1.New, secret)
	mac.Write(buf[:])
	sum := mac.Sum(nil)
	offset := sum[len(sum)-1] & 0x0f
	code := (uint32(sum[offset]&0x7f) << 24) |
		(uint32(sum[offset+1]) << 16) |
		(uint32(sum[offset+2]) << 8) |
		uint32(sum[offset+3])
	return fmt.Sprintf("%06d", code%1000000)
}

// totpReplayGuard prevents reusing the same TOTP step twice.
type totpReplayGuard struct {
	mu       sync.Mutex
	lastStep int64
}

func (g *totpReplayGuard) verifyAndConsume(secret []byte, submitted string, now time.Time) bool {
	code := strings.TrimSpace(submitted)
	if len(code) != totpDigits {
		return false
	}
	currentStep := now.Unix() / totpPeriodSec
	g.mu.Lock()
	defer g.mu.Unlock()
	for _, delta := range []int64{-1, 0, 1} {
		step := currentStep + delta
		if step <= 0 || step <= g.lastStep {
			continue
		}
		expected := totpCodeAt(secret, step)
		if hmac.Equal([]byte(code), []byte(expected)) {
			g.lastStep = step
			return true
		}
	}
	return false
}
