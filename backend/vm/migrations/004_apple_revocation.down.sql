DROP TABLE revocations, apple_grants;
ALTER TABLE reauth_tokens DROP COLUMN apple_token, DROP COLUMN apple_client;
