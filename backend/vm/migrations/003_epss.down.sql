ALTER TABLE cves RESET (fillfactor);
ALTER TABLE cves ADD COLUMN epss double precision, ADD COLUMN epss_at timestamptz;
UPDATE cves c SET epss = e.score,
  epss_at = (SELECT (cursor->>'date')::timestamptz FROM sources WHERE id = 'epss')
  FROM epss e WHERE e.cve_id = c.cve_id;
DROP TABLE epss;
