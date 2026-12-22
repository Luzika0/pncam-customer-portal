CREATE TABLE IF NOT EXISTS auth_transactions (
  id_hash TEXT PRIMARY KEY,
  state_hash TEXT NOT NULL,
  nonce TEXT NOT NULL,
  code_verifier TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_auth_transactions_expiry ON auth_transactions(expires_at);
