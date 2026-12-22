package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

const testCustomerUUID = "123e4567-e89b-12d3-a456-426614174000"

func TestVPSClientSignsExactRequest(t *testing.T) {
	secret := "0123456789abcdef0123456789abcdef"
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		digest := sha256.Sum256(body)
		bodyHash := hex.EncodeToString(digest[:])
		if got := r.Header.Get(vpsServiceBodyHashHeader); got != bodyHash {
			t.Errorf("body hash = %q, want %q", got, bodyHash)
		}
		timestamp := r.Header.Get(vpsServiceTimestampHeader)
		nonce := r.Header.Get(vpsServiceNonceHeader)
		if len(nonce) < 24 {
			t.Errorf("nonce too short: %q", nonce)
		}
		canonical := strings.Join([]string{"v1", testCustomerUUID, http.MethodPost, r.URL.RequestURI(), timestamp, nonce, bodyHash}, "\n")
		mac := hmac.New(sha256.New, []byte(secret))
		_, _ = mac.Write([]byte(canonical))
		want := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
		if !hmac.Equal([]byte(want), []byte(r.Header.Get(vpsServiceSignatureHeader))) {
			t.Errorf("invalid HMAC signature")
		}
		if r.Header.Get(vpsServiceCustomerHeader) != testCustomerUUID {
			t.Errorf("customer header mismatch")
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"uuid":"account"}`))
	}))
	defer server.Close()

	client, err := newVPSAdminClient(server.URL, secret)
	if err != nil { t.Fatal(err) }
	client.http = server.Client()
	client.now = func() time.Time { return time.Unix(1_800_000_000, 0) }
	result, err := client.createAccount(context.Background(), testCustomerUUID, map[string]any{"name":"Test"})
	if err != nil { t.Fatal(err) }
	var decoded map[string]string
	if err := json.Unmarshal(result, &decoded); err != nil { t.Fatal(err) }
	if decoded["uuid"] != "account" { t.Fatalf("unexpected response: %s", result) }
}

func TestVPSClientRejectsNonHTTPSURL(t *testing.T) {
	_, err := newVPSAdminClient("http://vps.example", strings.Repeat("s", 32))
	if err == nil { t.Fatal("expected HTTP URL to be rejected") }
}

func TestVPSClientRejectsInvalidCustomerUUID(t *testing.T) {
	client, err := newVPSAdminClient("https://vps.example", strings.Repeat("s", 32))
	if err != nil { t.Fatal(err) }
	if _, err := client.getAccount(context.Background(), "not-a-uuid", testCustomerUUID); err == nil {
		t.Fatal("expected invalid customer UUID to be rejected")
	}
}

func TestVPSClientRejectsOversizedBody(t *testing.T) {
	client, err := newVPSAdminClient("https://vps.example", strings.Repeat("s", 32))
	if err != nil { t.Fatal(err) }
	_, err = client.createAccount(context.Background(), testCustomerUUID, strings.Repeat("x", vpsMaxBodyBytes+1))
	if err == nil { t.Fatal("expected oversized body to be rejected") }
}

func TestVPSClientRejectsInvalidAccountUUID(t *testing.T) {
	client, err := newVPSAdminClient("https://vps.example", strings.Repeat("s", 32))
	if err != nil { t.Fatal(err) }
	if _, err := client.getAccount(context.Background(), testCustomerUUID, "../other"); err == nil {
		t.Fatal("expected invalid account UUID to be rejected")
	}
}
