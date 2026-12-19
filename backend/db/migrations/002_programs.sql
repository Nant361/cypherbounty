BEGIN;
SET LOCAL client_min_messages = warning;
SET LOCAL search_path TO cipherbounty;

-- One registered BSC Testnet deployment per address. The original sandbox
-- stays in its signed-off manifest so existing reports need no migration.
CREATE TABLE IF NOT EXISTS programs (
  vault text PRIMARY KEY CHECK (vault ~ '^0x[0-9A-Fa-f]{40}$'),
  sponsor text NOT NULL,
  policy jsonb NOT NULL,
  policy_hash text NOT NULL CHECK (policy_hash ~ '^0x[0-9a-f]{64}$'),
  deployment_hash text NOT NULL UNIQUE CHECK (deployment_hash ~ '^0x[0-9a-f]{64}$'),
  first_block bigint NOT NULL CHECK (first_block > 0),
  runtime_hash text NOT NULL CHECK (runtime_hash ~ '^0x[0-9a-f]{64}$'),
  approved_fingerprint text,
  approval_signature text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((approved_fingerprint IS NULL) = (approval_signature IS NULL)),
  FOREIGN KEY (vault, approved_fingerprint) REFERENCES report_keys(vault, fingerprint)
);
CREATE UNIQUE INDEX IF NOT EXISTS program_addresses ON programs(lower(vault));
CREATE INDEX IF NOT EXISTS programs_created ON programs(created_at DESC, vault);

-- Public event pointers only. Amounts and report identifiers never enter this table.
CREATE TABLE IF NOT EXISTS program_receipts (
  vault text NOT NULL CHECK (vault ~ '^0x[0-9A-Fa-f]{40}$'),
  tx_hash text NOT NULL CHECK (tx_hash ~ '^0x[0-9a-f]{64}$'),
  block_number bigint NOT NULL CHECK (block_number > 0),
  paid_award text CHECK (paid_award ~ '^0x[0-9a-f]{64}$'),
  PRIMARY KEY (vault, tx_hash),
  UNIQUE (vault, paid_award)
);
CREATE INDEX IF NOT EXISTS program_receipt_order ON program_receipts(vault, block_number DESC);
COMMIT;
