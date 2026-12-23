-- EPSS changes daily for much of the list. In the wide cves table every change rewrote the
-- row and all its indexes, about 6 GB a day with the full history. A narrow table avoids that.
CREATE TABLE epss (cve_id text PRIMARY KEY, score double precision NOT NULL)
  WITH (fillfactor = 80);
INSERT INTO epss SELECT cve_id, epss FROM cves WHERE epss IS NOT NULL;
ALTER TABLE cves DROP COLUMN epss, DROP COLUMN epss_at;
-- Room on each page lets a new score or date stay clear of the large search index.
ALTER TABLE cves SET (fillfactor = 85);
