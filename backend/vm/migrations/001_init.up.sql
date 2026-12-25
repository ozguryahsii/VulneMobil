-- Accounts and sessions. Only hashes of bearer secrets are stored.
CREATE TABLE users (
  id uuid PRIMARY KEY,
  provider text NOT NULL CHECK (provider IN ('apple', 'google')),
  subject text NOT NULL,
  language text NOT NULL DEFAULT 'tr' CHECK (language IN ('tr', 'en')),
  revision integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL,
  UNIQUE (provider, subject)
);
CREATE TABLE sessions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  access_hash bytea NOT NULL UNIQUE,
  access_expires timestamptz NOT NULL,
  refresh_hash bytea NOT NULL UNIQUE,
  refresh_expires timestamptz NOT NULL,
  previous_hash bytea UNIQUE,
  rotated_at timestamptz,
  used boolean NOT NULL DEFAULT false,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL
);
CREATE INDEX ON sessions (user_id);
CREATE TABLE challenges (
  nonce_hash bytea PRIMARY KEY,
  provider text,
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
CREATE TABLE reauth_tokens (
  token_hash bytea PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES sessions ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
CREATE TABLE desktop_logins (
  id uuid PRIMARY KEY,
  provider text NOT NULL,
  nonce text NOT NULL,
  device_hash bytea NOT NULL UNIQUE,
  user_code text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'confirmed', 'approved', 'denied', 'delivered')),
  browser_hash bytea,
  state_hash bytea UNIQUE,
  verifier text,
  id_token text,
  expires_at timestamptz NOT NULL
);
CREATE UNLOGGED TABLE rate_limits (
  bucket text NOT NULL,
  window_start timestamptz NOT NULL,
  hits integer NOT NULL,
  PRIMARY KEY (bucket, window_start)
);
CREATE TABLE idempotency (
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  operation text NOT NULL,
  key text NOT NULL,
  body_hash bytea NOT NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, operation, key)
);

-- Shared vulnerability data. Never joined into the guest feed with account tables.
CREATE TABLE vendors (id text PRIMARY KEY, name text NOT NULL, search text NOT NULL);
CREATE TABLE products (
  id text PRIMARY KEY,
  vendor_id text NOT NULL REFERENCES vendors,
  name text NOT NULL,
  search text NOT NULL
);
CREATE INDEX ON products (vendor_id);
CREATE TABLE cves (
  cve_id text PRIMARY KEY CHECK (cve_id ~ '^CVE-[0-9]{4}-[0-9]{4,}$'),
  texts jsonb NOT NULL,
  search text NOT NULL,
  published_at timestamptz NOT NULL,
  modified_at timestamptz NOT NULL,
  status text NOT NULL CHECK (status IN ('published', 'withdrawn')),
  cvss jsonb NOT NULL DEFAULT '[]',
  nvd_cvss jsonb NOT NULL DEFAULT '[]',
  max_score numeric(3, 1),
  scored_at timestamptz,
  epss double precision,
  epss_at timestamptz,
  kev boolean,
  exploited boolean NOT NULL DEFAULT false,
  exploited_at timestamptz,
  exploited_source jsonb,
  fix jsonb NOT NULL,
  fix_status text NOT NULL,
  fixed_at timestamptz,
  refs jsonb NOT NULL DEFAULT '[]',
  source_id text NOT NULL,
  first_seen_at timestamptz NOT NULL,
  checked_at timestamptz NOT NULL
);
CREATE INDEX ON cves (published_at DESC, cve_id);
CREATE INDEX ON cves (modified_at DESC, cve_id);
CREATE TABLE coverage (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  cve_id text NOT NULL REFERENCES cves ON DELETE CASCADE,
  product_id text NOT NULL REFERENCES products,
  source_id text NOT NULL,
  platform text,
  default_status text,
  versions jsonb NOT NULL
);
CREATE INDEX ON coverage (cve_id);
CREATE INDEX ON coverage (product_id);
CREATE TABLE cve_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  cve_id text NOT NULL REFERENCES cves ON DELETE CASCADE,
  event text NOT NULL,
  at timestamptz NOT NULL
);
CREATE INDEX ON cve_history (cve_id, id DESC);
CREATE TABLE sources (
  id text PRIMARY KEY,
  title text NOT NULL,
  url text,
  stale_after interval NOT NULL,
  checked_at timestamptz,
  attempted_at timestamptz,
  cursor jsonb,
  error text
);
CREATE TABLE kev (cve_id text PRIMARY KEY, added_at timestamptz NOT NULL, listed boolean NOT NULL);
CREATE TABLE retries (
  source_id text NOT NULL,
  cve_id text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  next_at timestamptz NOT NULL,
  expected timestamptz,
  error text NOT NULL,
  PRIMARY KEY (source_id, cve_id)
);

-- Transactional outbox. A first score, first exploitation proof and first fix occur once per CVE.
CREATE TABLE cve_changes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  cve_id text NOT NULL REFERENCES cves ON DELETE CASCADE,
  kind text NOT NULL,
  at timestamptz NOT NULL,
  processed_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  next_at timestamptz,
  error text
);
CREATE UNIQUE INDEX ON cve_changes (cve_id, kind) WHERE kind IN ('scored', 'exploited', 'patched');
CREATE INDEX ON cve_changes (id) WHERE processed_at IS NULL;

-- Account data.
CREATE TABLE inventory (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  product_id text NOT NULL REFERENCES products,
  version text,
  platform text,
  internet boolean,
  critical boolean,
  muted boolean NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL
);
CREATE INDEX ON inventory (user_id, created_at, id);
CREATE INDEX ON inventory (product_id);
CREATE TABLE findings (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  inventory_id uuid NOT NULL REFERENCES inventory ON DELETE CASCADE,
  cve_id text NOT NULL REFERENCES cves ON DELETE CASCADE,
  impact text NOT NULL,
  priority smallint NOT NULL,
  missing jsonb NOT NULL,
  reasons jsonb NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'deferred')),
  reason text NOT NULL DEFAULT '',
  until timestamptz,
  reminded boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 1,
  UNIQUE (inventory_id, cve_id)
);
CREATE INDEX ON findings (user_id, cve_id);
CREATE INDEX ON findings (cve_id);
CREATE INDEX ON findings (until) WHERE status = 'deferred' AND NOT reminded;
CREATE TABLE exposure (
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  cve_id text NOT NULL REFERENCES cves ON DELETE CASCADE,
  peak smallint NOT NULL,
  verified boolean NOT NULL DEFAULT false,
  PRIMARY KEY (user_id, cve_id)
);
CREATE TABLE subscriptions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('product', 'vendor', 'solution')),
  target_id text NOT NULL,
  created_at timestamptz NOT NULL,
  UNIQUE (user_id, kind, target_id)
);
CREATE INDEX ON subscriptions (target_id) WHERE kind = 'solution';
CREATE TABLE bookmarks (
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  cve_id text NOT NULL REFERENCES cves ON DELETE CASCADE,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, cve_id)
);
CREATE TABLE preferences (
  user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  mode text NOT NULL DEFAULT 'important',
  timezone text NOT NULL,
  quiet_start text,
  quiet_end text,
  bypass boolean NOT NULL DEFAULT false,
  solutions boolean NOT NULL DEFAULT true,
  general_min numeric(3, 1),
  general_since timestamptz,
  verify_critical boolean NOT NULL DEFAULT true,
  exploitation boolean NOT NULL DEFAULT false,
  exploitation_since timestamptz,
  revision integer NOT NULL DEFAULT 1
);
CREATE INDEX ON preferences (general_min) WHERE general_min IS NOT NULL;
CREATE INDEX ON preferences (user_id) WHERE exploitation;

-- One row per account, CVE and event key. push_round numbers the times it may ring.
CREATE TABLE alerts (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  cve_id text NOT NULL REFERENCES cves ON DELETE CASCADE,
  key text NOT NULL CHECK (key IN ('personal', 'urgent', 'general', 'exploited', 'patch')),
  event text NOT NULL,
  general boolean NOT NULL DEFAULT false,
  exploited boolean NOT NULL DEFAULT false,
  verify boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL,
  notify_at timestamptz,
  push_round integer NOT NULL DEFAULT 0,
  read boolean NOT NULL DEFAULT false,
  snooze_until timestamptz,
  cancelled_at timestamptz,
  revision integer NOT NULL DEFAULT 1,
  UNIQUE (user_id, cve_id, key)
);
CREATE INDEX ON alerts (user_id, created_at DESC, id);
CREATE TABLE devices (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES sessions ON DELETE CASCADE,
  client_id text NOT NULL,
  token text NOT NULL,
  environment text NOT NULL CHECK (environment IN ('sandbox', 'production')),
  permission text NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE (user_id, client_id),
  UNIQUE (token, environment)
);
CREATE TABLE deliveries (
  id uuid PRIMARY KEY,
  alert_id uuid NOT NULL REFERENCES alerts ON DELETE CASCADE,
  device_id uuid NOT NULL REFERENCES devices ON DELETE CASCADE,
  round integer NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sending', 'sent', 'batched', 'dropped', 'failed')),
  digest boolean NOT NULL DEFAULT false,
  due_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  detail text,
  created_at timestamptz NOT NULL,
  sent_at timestamptz,
  UNIQUE (alert_id, device_id, round)
);
CREATE INDEX ON deliveries (due_at) WHERE status IN ('pending', 'sending');

-- Substring search works without pg_trgm. The extension only makes it fast on the full CVE list.
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_available_extensions WHERE name = 'pg_trgm') THEN
    CREATE EXTENSION IF NOT EXISTS pg_trgm;
    CREATE INDEX ON products USING gin (search gin_trgm_ops);
    CREATE INDEX ON vendors USING gin (search gin_trgm_ops);
    CREATE INDEX ON cves USING gin (search gin_trgm_ops);
  END IF;
END $$;
