import type { components } from "./generated";
type Plan = components["schemas"]["Plan"];
type Cve = components["schemas"]["Cve"];
const levels = ["urgent", "high", "check", "review", "info"];

/** Products a record is about, each named once and the person's own first. */
export function productNames(
  cve: Pick<Cve, "products">,
  owned: string[] = [],
  most = 2,
) {
  const names = new Map(
    cve.products.map((p) => [p.productId, p.productName ?? p.productId]),
  );
  const all = [
    ...new Set(
      [...names]
        .sort(([a], [b]) => +owned.includes(b) - +owned.includes(a))
        .map(([, name]) => name),
    ),
  ];
  const rest = all.length - most;
  return all.slice(0, most).join(", ") + (rest > 0 ? ` +${rest}` : "");
}
/** A number of environments the API accepts, or null. */
export function parseCount(text: string) {
  const n = /^\d{1,6}$/.test(text.trim()) ? Number(text) : 0;
  return n >= 1 && n <= 100000 ? n : null;
}
/** Rounded down, so that 100 is shown only when everything is done. */
export const percent = (part: number, whole: number) =>
  whole ? Math.floor((100 * part) / whole) : 0;

export function ordered(plans: Plan[]) {
  const rank = (p: Plan) => levels.indexOf(p.priority);
  return {
    todo: plans
      .filter((p) => p.status === "open")
      .sort((a, b) => rank(a) - rank(b)),
    done: plans
      .filter((p) => p.status === "done")
      .sort((a, b) => Date.parse(b.completedAt!) - Date.parse(a.completedAt!)),
  };
}
export function totals(plans: Plan[]) {
  const products = new Map<
    string,
    { id: string; name: string; fixed: number; all: number }
  >();
  for (const p of plans) {
    const row = products.get(p.productId) ?? {
      id: p.productId,
      name: p.productName,
      fixed: 0,
      all: 0,
    };
    row.fixed += p.fixed;
    row.all += p.environments;
    products.set(p.productId, row);
  }
  const open = plans.filter((p) => p.status === "open");
  return {
    fixed: plans.reduce((n, p) => n + p.fixed, 0),
    all: plans.reduce((n, p) => n + p.environments, 0),
    waiting: open.filter((p) => p.fixed === p.environments).length,
    urgent: open.filter((p) => p.priority === "urgent").length,
    products: [...products.values()],
  };
}
/** Installations whose new version has open vulnerabilities, each named once. */
export function upgraded(done: Plan[]) {
  const seen = new Set<string>();
  return done.filter((p) => {
    if (!p.newVersionCveCount || seen.has(p.inventoryId)) return false;
    seen.add(p.inventoryId);
    return true;
  });
}
/** Versions that begin with the typed text, or contain it when none does. */
export function matching(versions: string[], typed: string) {
  const wanted = typed
    .trim()
    .toLowerCase()
    .replace(/^v(?=\d)/, "");
  const by = (test: (version: string) => boolean) =>
    versions.filter((v) => test(v.toLowerCase().replace(/^v/, "")));
  const first = by((v) => v.startsWith(wanted));
  return first.length ? first : by((v) => v.includes(wanted));
}
