package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"
)

func signedRequest(secret, customerID, nonce string, issuedAt time.Time) *http.Request {
	body := ""
	digest := sha256.Sum256([]byte(body))
	bodyHash := hex.EncodeToString(digest[:])
	timestamp := strconv.FormatInt(issuedAt.Unix(), 10)
	path := "/internal/v1/customer/context?view=basic"
	canonical := strings.Join([]string{"v1", customerID, http.MethodGet, path, timestamp, nonce, bodyHash}, "\n")
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write([]byte(canonical))
	req := httptest.NewRequest(http.MethodGet, path, nil)
	req.Header.Set("X-PNCAM-Customer", customerID)
	req.Header.Set("X-PNCAM-Timestamp", timestamp)
	req.Header.Set("X-PNCAM-Nonce", nonce)
	req.Header.Set("X-PNCAM-Content-SHA256", bodyHash)
	req.Header.Set("X-PNCAM-Signature", base64.RawURLEncoding.EncodeToString(mac.Sum(nil)))
	return req
}

func TestSignedCustomerAssertionAcceptsValidRequest(t *testing.T) {
	secret := "0123456789abcdef0123456789abcdef"
	replay := newReplayGuard()
	handler := signedCustomerAssertion(secret, replay, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if got := r.Context().Value(customerIDKey{}); got != "123e4567-e89b-12d3-a456-426614174000" {
			t.Fatalf("customer ID = %v, want 123e4567-e89b-12d3-a456-426614174000", got)
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	req := signedRequest(secret, "123e4567-e89b-12d3-a456-426614174000", "nonce-unique-0001", time.Now())
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusNoContent { t.Fatalf("status = %d, want %d; body=%s", rec.Code, http.StatusNoContent, rec.Body.String()) }
}

func TestSignedCustomerAssertionRejectsReplay(t *testing.T) {
	secret := "0123456789abcdef0123456789abcdef"
	replay := newReplayGuard()
	handler := signedCustomerAssertion(secret, replay, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) }))
	req := signedRequest(secret, "123e4567-e89b-12d3-a456-426614174000", "nonce-unique-0002", time.Now())
	first := httptest.NewRecorder()
	handler.ServeHTTP(first, req)
	second := httptest.NewRecorder()
	handler.ServeHTTP(second, signedRequest(secret, "123e4567-e89b-12d3-a456-426614174000", "nonce-unique-0002", time.Now()))
	if first.Code != http.StatusNoContent { t.Fatalf("first status = %d", first.Code) }
	if second.Code != http.StatusUnauthorized { t.Fatalf("replay status = %d, want 401", second.Code) }
}

func TestSignedCustomerAssertionRejectsExpiredRequest(t *testing.T) {
	secret := "0123456789abcdef0123456789abcdef"
	handler := signedCustomerAssertion(secret, newReplayGuard(), http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) }))
	req := signedRequest(secret, "123e4567-e89b-12d3-a456-426614174000", "nonce-unique-0003", time.Now().Add(-time.Minute))
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized { t.Fatalf("status = %d, want 401", rec.Code) }
}

func TestSignedCustomerAssertionRejectsTamperedPath(t *testing.T) {
	secret := "0123456789abcdef0123456789abcdef"
	handler := signedCustomerAssertion(secret, newReplayGuard(), http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) }))
	req := signedRequest(secret, "123e4567-e89b-12d3-a456-426614174000", "nonce-unique-0004", time.Now())
	req.URL.Path = "/internal/v1/customer/other"
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized { t.Fatalf("status = %d, want 401", rec.Code) }
}
