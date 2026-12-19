BEGIN;
SET LOCAL client_min_messages = warning;
SET LOCAL search_path TO cipherbounty;

-- The local operator can preserve an individual report during review or a dispute.
ALTER TABLE reports ADD COLUMN IF NOT EXISTS retention_hold boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS reports_retention ON reports (vault,updated_at)
  WHERE NOT retention_hold AND state IN ('Rejected','Duplicate','Closed');
COMMIT;
