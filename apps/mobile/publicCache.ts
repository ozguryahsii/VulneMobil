import type { components } from "./generated";
type Page = components["schemas"]["PublicPage"];
export function publicSnapshot(page: Page): Page {
  if (!Number.isFinite(Date.parse(page.asOf)) || !Array.isArray(page.items))
    throw Error("Invalid public feed");
  const items = page.items.slice(0, 30).map((c) => {
    if (
      !Array.isArray(c.matches) ||
      c.matches.length ||
      !/^CVE-\d{4}-\d{4,}$/.test(c.cveId)
    )
      throw Error("Not public");
    const {
      cveId,
      title,
      summary,
      publishedAt,
      modifiedAt,
      status,
      remediation: r,
    } = c;
    const fields = [title, summary, publishedAt, modifiedAt, r.checkedAt];
    const lists = [r.fixedVersions, r.steps, r.workarounds, r.verification];
    if (
      !fields.every((x) => typeof x === "string") ||
      !lists.every(
        (xs) => Array.isArray(xs) && xs.every((x) => typeof x === "string"),
      )
    )
      throw Error("Malformed public record");
    return {
      cveId,
      title,
      summary,
      publishedAt,
      modifiedAt,
      status,
      products: [],
      matches: [],
      sources: [],
      kev: null,
      epss: null,
      epssAt: null,
      cvss: c.cvss
        .filter((x) => Number.isFinite(x.score))
        .map((x) => ({
          score: x.score,
          version: x.version,
          sourceId: x.sourceId,
        })),
      remediation: {
        status: r.status,
        checkedAt: r.checkedAt,
        fixedVersions: r.fixedVersions,
        patchIds: [],
        steps: r.steps,
        workarounds: r.workarounds,
        verification: r.verification,
        sourceRefs: [],
      },
    };
  });
  return { items, asOf: page.asOf, nextCursor: null };
}
export function restorePublic(raw: string | null) {
  try {
    return raw ? publicSnapshot(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}
