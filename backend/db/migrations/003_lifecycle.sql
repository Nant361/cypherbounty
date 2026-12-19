BEGIN;
SET LOCAL client_min_messages = warning;
SET LOCAL search_path TO cipherbounty;

-- The committed policy always contains the original triager. Role snapshots are separate.
ALTER TABLE programs
  ADD COLUMN IF NOT EXISTS active_triager text,
  ADD COLUMN IF NOT EXISTS nominee text,
  ADD COLUMN IF NOT EXISTS triager_epoch bigint NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS role_block bigint NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS triager_approvals (
  vault text NOT NULL REFERENCES programs(vault), epoch bigint NOT NULL,
  triager text NOT NULL, fingerprint text NOT NULL, signature text NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (vault,epoch),
  FOREIGN KEY (vault, fingerprint) REFERENCES report_keys(vault, fingerprint)
);
INSERT INTO triager_approvals(vault,epoch,triager,fingerprint,signature)
  SELECT vault,triager_epoch,coalesce(active_triager,policy->>'triager'),approved_fingerprint,approval_signature
  FROM programs WHERE approved_fingerprint IS NOT NULL ON CONFLICT DO NOTHING;

ALTER TABLE reports
  ADD COLUMN IF NOT EXISTS review_epoch bigint NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS proof_url text,
  ADD COLUMN IF NOT EXISTS merge_sha text,
  ADD COLUMN IF NOT EXISTS merged_at timestamptz,
  DROP CONSTRAINT IF EXISTS reports_state_check,
  DROP CONSTRAINT IF EXISTS reports_ciphertext_check;
ALTER TABLE reports
  ADD CONSTRAINT reports_state_check CHECK
    (state IN ('Submitted','In review','Accepted','Rejected','Duplicate','Remediated','Closed')),
  ADD CONSTRAINT reports_ciphertext_check CHECK (octet_length(ciphertext) <= 4200000);

CREATE TABLE IF NOT EXISTS report_events (
  report_id uuid NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  revision integer NOT NULL, state text NOT NULL, actor text,
  kind text NOT NULL CHECK (kind IN ('state','handoff','import')),
  occurred_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (report_id,revision)
);
-- Never invent transition timestamps for legacy rows.
INSERT INTO report_events(report_id,revision,state,kind,occurred_at)
  SELECT id,revision,state,'import',updated_at FROM reports ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS report_notes (
  report_id uuid NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('feedback','recommendation')),
  sender text NOT NULL, recipient text NOT NULL, epoch bigint NOT NULL,
  ciphertext text NOT NULL CHECK (octet_length(ciphertext) <= 65536),
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (report_id,kind,epoch), CHECK (sender <> recipient)
);
-- A draft is sealed for author and sponsor. Clear text arrives only on joint publication.
CREATE TABLE IF NOT EXISTS disclosures (
  report_id uuid PRIMARY KEY REFERENCES reports(id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision > 0), editor text NOT NULL,
  ciphertext text NOT NULL CHECK (octet_length(ciphertext) <= 65536),
  digest text NOT NULL CHECK (digest ~ '^0x[0-9a-f]{64}$'),
  author_signature text, sponsor_signature text,
  published_text text, published_at timestamptz,
  CHECK ((published_text IS NULL) = (published_at IS NULL)),
  CHECK (published_at IS NULL OR (author_signature IS NOT NULL AND sponsor_signature IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS disclosure_published ON disclosures(published_at DESC) WHERE published_at IS NOT NULL;

-- Confirmed public events, including the canonical block identity for reorg handling.
ALTER TABLE program_receipts ADD COLUMN IF NOT EXISTS block_hash text CHECK (block_hash ~ '^0x[0-9a-f]{64}$');
CREATE TABLE IF NOT EXISTS chain_events (
  chain_id smallint NOT NULL DEFAULT 97 CHECK (chain_id = 97),
  vault text NOT NULL, tx_hash text NOT NULL, log_index integer NOT NULL,
  block_number bigint NOT NULL, block_hash text NOT NULL,
  action text NOT NULL, outcome text NOT NULL, paid_award text,
  PRIMARY KEY (chain_id,tx_hash,log_index), UNIQUE(vault,paid_award)
);
CREATE INDEX IF NOT EXISTS event_order ON chain_events(vault, block_number DESC, log_index DESC);
UPDATE program_receipts p SET block_hash=e.block_hash FROM chain_events e
  WHERE p.vault=e.vault AND p.tx_hash=e.tx_hash AND p.block_number=e.block_number AND p.block_hash IS NULL;
CREATE TABLE IF NOT EXISTS index_checkpoints (
  vault text PRIMARY KEY, block_number bigint NOT NULL, block_hash text NOT NULL
);
COMMIT;
