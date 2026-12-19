BEGIN;
SET LOCAL client_min_messages = warning;
CREATE SCHEMA IF NOT EXISTS cipherbounty;
SET LOCAL search_path TO cipherbounty;

CREATE TABLE IF NOT EXISTS challenges (
  digest text PRIMARY KEY, wallet text NOT NULL, nonce text NOT NULL,
  message text NOT NULL, origin text NOT NULL, expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  digest text PRIMARY KEY, wallet text NOT NULL, origin text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS challenges_expiry ON challenges (expires_at);
CREATE TABLE IF NOT EXISTS request_windows (
  wallet text NOT NULL, action text NOT NULL, started_at timestamptz NOT NULL, attempts integer NOT NULL,
  PRIMARY KEY (wallet, action)
);
CREATE INDEX IF NOT EXISTS windows_expiry ON request_windows (started_at);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions (expires_at);
CREATE TABLE IF NOT EXISTS report_keys (
  vault text NOT NULL, wallet text NOT NULL, fingerprint text NOT NULL,
  armor text NOT NULL, signature text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (vault, wallet), UNIQUE(vault, fingerprint)
);
CREATE TABLE IF NOT EXISTS reports (
  id uuid PRIMARY KEY, vault text NOT NULL, author text NOT NULL, triager text NOT NULL,
  ciphertext text NOT NULL CHECK (octet_length(ciphertext) <= 65536),
  award_id text NOT NULL, consent_nonce text NOT NULL, deadline bigint NOT NULL,
  signature text NOT NULL, state text NOT NULL DEFAULT 'Submitted'
    CHECK (state IN ('Submitted', 'In review', 'Accepted', 'Rejected', 'Duplicate')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(vault, award_id), UNIQUE(vault, author, consent_nonce),
  FOREIGN KEY (vault,author) REFERENCES report_keys(vault,wallet),
  FOREIGN KEY (vault,triager) REFERENCES report_keys(vault,wallet)
);
CREATE INDEX IF NOT EXISTS reports_author ON reports(vault,author,created_at DESC);
CREATE INDEX IF NOT EXISTS reports_inbox ON reports(vault,triager,created_at DESC);
COMMIT;
