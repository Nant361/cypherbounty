BEGIN;
SET LOCAL client_min_messages = warning;
SET LOCAL search_path TO cipherbounty;

ALTER TABLE sessions ADD COLUMN IF NOT EXISTS role text
  CHECK (role IN ('researcher', 'customer', 'triager'));
-- An earlier session proves wallet ownership but has no explicit role choice.
DELETE FROM sessions WHERE role IS NULL;
ALTER TABLE sessions ALTER COLUMN role SET NOT NULL;
COMMIT;
