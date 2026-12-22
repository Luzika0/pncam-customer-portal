package main

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const (
	vpsServiceCustomerHeader = "X-PNCAM-Service-Customer"
	vpsServiceTimestampHeader = "X-PNCAM-Service-Timestamp"
	vpsServiceNonceHeader = "X-PNCAM-Service-Nonce"
	vpsServiceBodyHashHeader = "X-PNCAM-Service-Content-SHA256"
	vpsServiceSignatureHeader = "X-PNCAM-Service-Signature"
	vpsMaxBodyBytes = 16 << 10
)

var errVPSResponseTooLarge = errors.New("VPS Admin API response exceeds 1 MiB")

// vpsAdminClient calls only the restricted customer-service endpoints on the
// existing VPS Admin API. The secret is the exact CUSTOMER_SERVICE_HMAC_SECRET
// value configured on the VPS; it is never sent outside the signature.
type vpsAdminClient struct {
	baseURL string
	secret  []byte
	http    *http.Client
	now     func() time.Time
}

func newVPSAdminClient(baseURL, secret string) (*vpsAdminClient, error) {
	parsed, err := url.Parse(strings.TrimSpace(baseURL))
	if err != nil || parsed.Scheme != "https" || parsed.Host == "" || parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" {
		return nil, errors.New("VPS_CUSTOMER_API_URL must be an HTTPS origin or base path without credentials, query, or fragment")
	}
	if len(secret) < 32 {
		return nil, errors.New("VPS_CUSTOMER_SERVICE_HMAC_SECRET must contain at least 32 bytes")
	}
	return &vpsAdminClient{
		baseURL: strings.TrimRight(parsed.String(), "/"),
		secret:  []byte(secret),
		http: &http.Client{
			Timeout: 10 * time.Second,
			CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
		now: time.Now,
	}, nil
}

func (c *vpsAdminClient) getAccount(ctx context.Context, customerID, accountID string) (json.RawMessage, error) {
	if !isUUID(accountID) { return nil, errors.New("VPN account ID must be a UUID") }
	return c.do(ctx, http.MethodGet, customerID, "/internal/v1/customer/accounts/"+url.PathEscape(accountID), nil)
}

func (c *vpsAdminClient) createAccount(ctx context.Context, customerID string, account any) (json.RawMessage, error) {
	body, err := json.Marshal(account)
	if err != nil {
		return nil, fmt.Errorf("encode VPS account: %w", err)
	}
	return c.do(ctx, http.MethodPost, customerID, "/internal/v1/customer/accounts", body)
}

func (c *vpsAdminClient) patchAccount(ctx context.Context, customerID, accountID string, patch any) (json.RawMessage, error) {
	if !isUUID(accountID) { return nil, errors.New("VPN account ID must be a UUID") }
	body, err := json.Marshal(patch)
	if err != nil {
		return nil, fmt.Errorf("encode VPS account patch: %w", err)
	}
	return c.do(ctx, http.MethodPatch, customerID, "/internal/v1/customer/accounts/"+url.PathEscape(accountID), body)
}

func (c *vpsAdminClient) do(ctx context.Context, method, customerID, path string, body []byte) (json.RawMessage, error) {
	if !isUUID(customerID) {
		return nil, errors.New("customer ID must be a UUID")
	}
	if len(body) > vpsMaxBodyBytes {
		return nil, fmt.Errorf("VPS request body exceeds %d bytes", vpsMaxBodyBytes)
	}
	target := c.baseURL + path
	req, err := http.NewRequestWithContext(ctx, method, target, bytes.NewReader(body))
	if err != nil {
		return nil, fmt.Errorf("build VPS request: %w", err)
	}

	timestamp := fmt.Sprintf("%d", c.now().Unix())
	nonceBytes := make([]byte, 24)
	if _, err := rand.Read(nonceBytes); err != nil {
		return nil, fmt.Errorf("generate VPS request nonce: %w", err)
	}
	nonce := base64.RawURLEncoding.EncodeToString(nonceBytes)
	digest := sha256.Sum256(body)
	bodyHash := hex.EncodeToString(digest[:])
	canonical := strings.Join([]string{"v1", customerID, method, req.URL.RequestURI(), timestamp, nonce, bodyHash}, "\n")
	mac := hmac.New(sha256.New, c.secret)
	_, _ = mac.Write([]byte(canonical))

	req.Header.Set(vpsServiceCustomerHeader, customerID)
	req.Header.Set(vpsServiceTimestampHeader, timestamp)
	req.Header.Set(vpsServiceNonceHeader, nonce)
	req.Header.Set(vpsServiceBodyHashHeader, bodyHash)
	req.Header.Set(vpsServiceSignatureHeader, base64.RawURLEncoding.EncodeToString(mac.Sum(nil)))
	if len(body) > 0 {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("call VPS Admin API: %w", err)
	}
	defer resp.Body.Close()
	responseBody, err := io.ReadAll(io.LimitReader(resp.Body, (1<<20)+1))
	if err != nil {
		return nil, fmt.Errorf("read VPS Admin API response: %w", err)
	}
	if len(responseBody) > 1<<20 {
		return nil, errVPSResponseTooLarge
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("VPS Admin API returned HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(responseBody)))
	}
	if len(responseBody) == 0 {
		return json.RawMessage("{}"), nil
	}
	if !json.Valid(responseBody) {
		return nil, errors.New("VPS Admin API returned invalid JSON")
	}
	return json.RawMessage(responseBody), nil
}

func isUUID(value string) bool {
	if len(value) != 36 || value[8] != '-' || value[13] != '-' || value[18] != '-' || value[23] != '-' {
		return false
	}
	for i, ch := range value {
		if i == 8 || i == 13 || i == 18 || i == 23 {
			continue
		}
		if !((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F')) {
			return false
		}
	}
	return true
}
