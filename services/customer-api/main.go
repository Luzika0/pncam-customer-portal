package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"context"
	"errors"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	maxBodyBytes = 1 << 20
	assertionWindow = 30 * time.Second
	nonceRetention = 2 * time.Minute
)

type customerIDKey struct{}

type replayGuard struct {
	mu sync.Mutex
	seen map[string]time.Time
}

func newReplayGuard() *replayGuard { return &replayGuard{seen: make(map[string]time.Time)} }

func (g *replayGuard) use(nonce string, now time.Time) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	for key, expiry := range g.seen {
		if !expiry.After(now) { delete(g.seen, key) }
	}
	if _, exists := g.seen[nonce]; exists { return false }
	g.seen[nonce] = now.Add(nonceRetention)
	return true
}

func main() {
	secret := os.Getenv("CUSTOMER_API_HMAC_SECRET")
	if len(secret) < 32 {
		log.Fatal("CUSTOMER_API_HMAC_SECRET must contain at least 32 bytes")
	}
	replay := newReplayGuard()
	vpsClient, vpsErr := newVPSAdminClient(os.Getenv("VPS_CUSTOMER_API_URL"), os.Getenv("VPS_CUSTOMER_SERVICE_HMAC_SECRET"))
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "service": "pncam-customer-api"})
	})
	mux.Handle("GET /internal/v1/customer/context", signedCustomerAssertion(secret, replay, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		customerID, _ := r.Context().Value(customerIDKey{}).(string)
		writeJSON(w, http.StatusOK, map[string]string{"customer_id": customerID})
	})))
	mux.Handle("GET /internal/v1/customer/accounts/{accountID}", signedCustomerAssertion(secret, replay, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if vpsErr != nil || vpsClient == nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "vps_customer_api_not_configured"})
			return
		}
		customerID, _ := r.Context().Value(customerIDKey{}).(string)
		accountID := r.PathValue("accountID")
		result, err := vpsClient.getAccount(r.Context(), customerID, accountID)
		if err != nil {
			log.Printf("VPS account read failed: %v", err)
			writeJSON(w, http.StatusBadGateway, map[string]string{"error": "vps_account_unavailable"})
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(result)
	})))
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "not_found"})
	})

	server := &http.Server{
		Addr: ":" + env("PORT", "8080"),
		Handler: securityHeaders(mux),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout: 15 * time.Second,
		WriteTimeout: 30 * time.Second,
		IdleTimeout: 60 * time.Second,
	}
	log.Printf("customer API listening on %s", server.Addr)
	log.Fatal(server.ListenAndServe())
}

func signedCustomerAssertion(secret string, replay *replayGuard, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		customerID := r.Header.Get("X-PNCAM-Customer")
		timestampText := r.Header.Get("X-PNCAM-Timestamp")
		nonce := r.Header.Get("X-PNCAM-Nonce")
		bodyHash := r.Header.Get("X-PNCAM-Content-SHA256")
		signature := r.Header.Get("X-PNCAM-Signature")
		if !isUUID(customerID) || timestampText == "" || len(nonce) < 16 || len(nonce) > 128 || bodyHash == "" || signature == "" {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "missing_customer_assertion"})
			return
		}
		timestamp, err := strconv.ParseInt(timestampText, 10, 64)
		if err != nil {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid_customer_assertion"})
			return
		}
		now := time.Now()
		issuedAt := time.Unix(timestamp, 0)
		if issuedAt.Before(now.Add(-assertionWindow)) || issuedAt.After(now.Add(assertionWindow)) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "expired_customer_assertion"})
			return
		}
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBodyBytes))
		if err != nil {
			writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "request_body_too_large"})
			return
		}
		_ = r.Body.Close()
		r.Body = io.NopCloser(strings.NewReader(string(body)))
		digest := sha256.Sum256(body)
		actualBodyHash := hex.EncodeToString(digest[:])
		if !hmac.Equal([]byte(actualBodyHash), []byte(bodyHash)) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid_customer_assertion"})
			return
		}
		canonical := strings.Join([]string{"v1", customerID, r.Method, r.URL.RequestURI(), timestampText, nonce, bodyHash}, "\n")
		mac := hmac.New(sha256.New, []byte(secret))
		_, _ = mac.Write([]byte(canonical))
		expected := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
		if !hmac.Equal([]byte(expected), []byte(signature)) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid_customer_assertion"})
			return
		}
		if !replay.use(nonce, now) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "replayed_customer_assertion"})
			return
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), customerIDKey{}, customerID)))
	})
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func env(key, fallback string) string {
	if value := os.Getenv(key); value != "" { return value }
	return fallback
}
