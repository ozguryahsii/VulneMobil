-- How many environments run an installation. NULL means the user has not said.
ALTER TABLE inventory ADD COLUMN environments integer CHECK (environments BETWEEN 1 AND 100000);

-- The user's to-do list: one entry per installation and CVE being fixed.
CREATE TABLE plans (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  inventory_id uuid NOT NULL REFERENCES inventory ON DELETE CASCADE,
  cve_id text NOT NULL REFERENCES cves ON DELETE CASCADE,
  environments integer NOT NULL CHECK (environments BETWEEN 1 AND 100000),
  fixed integer NOT NULL DEFAULT 0,
  -- The version being replaced, and the one that replaced it once completed.
  version text,
  new_version text,
  created_at timestamptz NOT NULL,
  completed_at timestamptz,
  revision integer NOT NULL DEFAULT 1,
  CHECK (fixed BETWEEN 0 AND environments)
);
CREATE UNIQUE INDEX ON plans (inventory_id, cve_id) WHERE completed_at IS NULL;
CREATE INDEX ON plans (user_id, created_at, id);
CREATE INDEX ON plans (cve_id);
