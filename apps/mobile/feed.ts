import type { components } from "./generated";
type S = components["schemas"];

export const sorts = [
  "personal",
  "published",
  "modified",
  "cve",
  "score",
] as const;
export type Sort = (typeof sorts)[number];
/** What the feed shows. Nothing here is saved: a new start shows everything again. */
export type View = {
  /** Only vulnerabilities in the person's own products. */
  mine: boolean;
  /** null follows the tab: own products by priority, everything by date. */
  sort: Sort | null;
  exploited: boolean | null;
  picks: string[];
  q: string;
  vendor: string;
  product: string;
  since: string;
};
export const everything: View = {
  mine: false,
  sort: null,
  exploited: null,
  picks: [],
  q: "",
  vendor: "",
  product: "",
  since: "",
};
export const following = "scope=following";
export const usualSort = (mine: boolean): Sort =>
  mine ? "personal" : "published";
export const sortOf = (v: View) => v.sort ?? usualSort(v.mine);
/** Following is a scope of its own, so it cannot narrow the person's own products. */
const picked = (v: View) => v.picks.filter((p) => !v.mine || p !== following);
export const filterCount = (v: View) =>
  picked(v).length +
  [v.exploited !== null, v.vendor, v.product, v.since].filter(Boolean).length;

export function feedPath(v: View) {
  const enc = encodeURIComponent;
  const since = v.since.trim() && new Date(v.since.trim()).toISOString();
  return [
    "cves?sort=" + sortOf(v),
    v.mine && "scope=personal",
    v.q.trim() && "q=" + enc(v.q.trim()),
    v.exploited !== null && "exploited=" + v.exploited,
    ...picked(v),
    v.vendor.trim() && "vendorId=" + enc(v.vendor.trim()),
    v.product.trim() && "productId=" + enc(v.product.trim()),
    since && "since=" + enc(since),
  ]
    .filter(Boolean)
    .join("&");
}

export function versionRange(r: S["Range"], en: boolean) {
  const from = r.fromInclusive,
    last = r.untilInclusive,
    next = r.untilExclusive;
  const range =
    from && from === last
      ? from
      : last
        ? (from && from + " – ") + last + (en ? " (inclusive)" : " (dahil)")
        : next
          ? en
            ? (from ? from + " up to, not including, " : "before ") + next
            : (from && from + " – ") + next + " öncesi"
          : from
            ? from + (en ? " and later" : " ve sonrası")
            : "";
  return [range, r.platform].filter(Boolean).join(" · ");
}
/** One line per product with its affected versions, the person's own products first. */
export function affectedVersions(
  cve: Pick<S["Cve"], "products">,
  en: boolean,
  owned: string[] = [],
  most = { products: 2, ranges: 5 },
) {
  const lines = new Map<string, { own: boolean; ranges: Set<string> }>();
  for (const r of cve.products) {
    // A platform alone says nothing about versions.
    if (!r.fromInclusive && !r.untilInclusive && !r.untilExclusive) continue;
    const name = r.productName ?? r.productId;
    const line = lines.get(name) ?? { own: false, ranges: new Set() };
    line.own ||= owned.includes(r.productId);
    line.ranges.add(versionRange(r, en));
    lines.set(name, line);
  }
  const several =
    new Set(cve.products.map((r) => r.productName ?? r.productId)).size > 1;
  return [...lines]
    .sort(([, a], [, b]) => +b.own - +a.own)
    .slice(0, most.products)
    .map(([name, { ranges }]) => {
      const all = [...ranges];
      const rest = all.length - most.ranges;
      return (
        (several ? name + ": " : "") +
        all.slice(0, most.ranges).join(", ") +
        (rest > 0 ? ` +${rest}` : "")
      );
    })
    .join("\n");
}
