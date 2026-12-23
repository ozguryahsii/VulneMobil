-- Apple asks apps to withdraw their access when an account is deleted. The tokens below live
-- for minutes, except in revocations, where a row stays only until Apple has answered.
CREATE TABLE apple_grants (
  proof_hash bytea PRIMARY KEY,
  token text NOT NULL,
  client_id text NOT NULL,
  expires_at timestamptz NOT NULL
);
ALTER TABLE reauth_tokens ADD COLUMN apple_token text, ADD COLUMN apple_client text;
CREATE TABLE revocations (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  token text NOT NULL,
  client_id text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  next_at timestamptz NOT NULL
);
