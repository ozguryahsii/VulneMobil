-- The feed can also be read by CVE number and by score. "CVE-2026-10000" follows "CVE-2026-9999",
-- so the number is compared by year, then length, then text.
CREATE INDEX cves_by_number ON cves (left(cve_id, 8) DESC, length(cve_id) DESC, cve_id DESC);
CREATE INDEX cves_by_score ON cves (coalesce(max_score, -1) DESC, published_at DESC, cve_id);
