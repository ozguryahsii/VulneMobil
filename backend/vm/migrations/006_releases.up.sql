-- Every published version of well-known products, from endoflife.date. names holds [vendor, product]
-- pairs that connect them to the products of the CVE records.
CREATE TABLE releases (
  id text PRIMARY KEY,
  title text NOT NULL,
  names jsonb NOT NULL,
  versions text[] NOT NULL
);
