// The link another app opens on a product: vulnemobil://incele?v=1&urun=nginx&surum=1.18.0
// docs/ANYANY.md describes it. Everything in it is untrusted text.
import list from "../../contracts/anyany-products.json";
import type { components } from "./generated";
type Product = components["schemas"]["Product"];
export type Incele = {
  ok: true;
  v: string;
  urun: string;
  surum?: string;
  dagitim?: string;
  cpe?: string;
  kaynak?: string;
};
/** surum_yeni: written for a later version of the app. okunamadi: anything else. */
export type Hata = { ok: false; sebep: "okunamadi" | "surum_yeni" };
const unreadable: Hata = { ok: false, sebep: "okunamadi" };
const rules = {
  v: /^\d{1,3}(\.\d{1,3}){0,2}$/,
  urun: /^[A-Za-z0-9 .\-_+/]{1,64}$/,
  surum: /^[A-Za-z0-9.\-_+:~]{1,32}$/,
  dagitim: /^[A-Za-z0-9-]{1,24}$/,
  cpe: /^cpe:2\.3:[!-~]{1,248}$/,
  kaynak: /^[A-Za-z0-9._-]{1,32}$/,
};
type Field = keyof typeof rules;
const address = /^vulnemobil:\/\/\/?incele\/?(?:\?([^#]*))?(?:#.*)?$/is;
export const isIncele = (url: string) => address.test(url);

/** Reads the raw text itself: the URL classes of iOS and Chromium differ in details. */
export function parseIncele(url: string): Incele | Hata {
  const query = url.length <= 2048 ? address.exec(url) : null;
  if (!query) return unreadable;
  const found: Partial<Record<Field, string>> = {};
  for (const part of (query[1] ?? "").split("&")) {
    const [, name, raw = ""] = /^([^=]*)=?(.*)$/s.exec(part)!;
    if (!Object.hasOwn(rules, name)) continue;
    let value: string;
    try {
      // A form writes a space as "+", so a plus sign itself arrives as %2B.
      value = decodeURIComponent(raw.replace(/\+/g, " "));
    } catch {
      return unreadable;
    }
    // Checked before trimming, which would drop a line break at the end unseen.
    if (/[\u0000-\u001f\u007f]/.test(value)) return unreadable;
    value = value.trim();
    if (!value) continue;
    // The same field twice could mean one thing to the sender and another here.
    if (found[name as Field] !== undefined) return unreadable;
    found[name as Field] = value;
  }
  const v = found.v ?? "1";
  if (!rules.v.test(v)) return unreadable;
  // Before the other fields: a later format may allow more in them.
  if (Number(v.split(".")[0]) !== 1) return { ok: false, sebep: "surum_yeni" };
  if (!found.urun) return unreadable;
  for (const name of Object.keys(found) as Field[])
    if (!rules[name].test(found[name]!)) return unreadable;
  // Allowed characters, but a path and no product.
  if (/(^|\/)\.\.(\/|$)/.test(found.urun)) return unreadable;
  return { ...found, ok: true, v, urun: found.urun };
}

export const letters = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
export type Known = (typeof list.products)[number];
/** The entry of the shared list that a name belongs to. */
export function known(urun: string): Known | undefined {
  const name = letters(urun);
  return list.products.find((p) =>
    [p.id, p.name, ...p.aliases].some((a) => letters(a) === name),
  );
}
/** The name to show: an id of the shared list becomes its name. */
export function shown(urun: string) {
  const name = letters(urun);
  return (
    list.products.find((p) => [p.id, p.name].some((a) => letters(a) === name))
      ?.name ?? urun
  );
}
/** surum, or the version inside the CPE when the link has no other. */
export function versionOf(link: Incele): string | undefined {
  const inside = link.cpe?.split(/(?<!\\):/)[5]?.replace(/\\(.)/g, "$1");
  return (
    link.surum ??
    (inside && /\d/.test(inside) && rules.surum.test(inside)
      ? inside
      : undefined)
  );
}

export type Find = (ask: { q?: string; cpe?: string }) => Promise<Product[]>;
/**
 * The catalog entries behind a link: by CPE first, then by name. sure is false when they
 * only resemble the name, so that the person picks instead of the app.
 */
export async function locate(
  link: Incele,
  find: Find,
): Promise<{ sure: boolean; items: Product[] }> {
  const entry = known(link.urun);
  for (const cpe of new Set([link.cpe, entry?.cpe])) {
    if (!cpe) continue;
    const items = await find({ cpe }).catch((e) => {
      // A CPE the server cannot read is no reason to give up on the name.
      if (/^Error: 422/.test(String(e))) return [];
      throw e;
    });
    if (items.length) return { sure: true, items };
  }
  const names = [link.urun, ...(entry ? [entry.name, ...entry.aliases] : [])];
  const asked = new Map(names.map((n) => [letters(n), n] as const));
  let near: Product[] = [];
  for (const [key, q] of [...asked].filter(([k]) => k.length > 2).slice(0, 4)) {
    const items = await find({ q });
    const same = items.filter((p) =>
      [p.name, (p.vendorName ?? "") + p.name].some((n) => letters(n) === key),
    );
    // The list knows this product by a CPE that the catalog lacks, so a namesake may be another.
    if (same.length) return { sure: !entry?.cpe, items: same };
    // Only for the name in the link: a short alias such as "rdp" is part of many others.
    if (key === letters(link.urun)) near = items;
  }
  return { sure: false, items: near.slice(0, 8) };
}
