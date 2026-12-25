import { qualifies } from "./alerts";
import type { components } from "./generated";
import { known, letters } from "./incele";
import type { Source } from "./LinkScreen";
type S = components["schemas"];
export type Unit = {
  id: number;
  /** Absent for the sample gateway, which the demo events are about. */
  product?: { id: string; name: string };
  version: string;
  platform?: string;
  internet?: boolean;
  critical?: boolean;
  findings?: Record<
    number,
    { status: "resolved" | "excluded" | "deferred"; at: number; until?: number }
  >;
  muted: boolean;
};
export function decide({
  version,
  score = 9.4,
  kev = false,
  internet = false,
  critical = false,
  followingOnly = false,
  differentPlatform = false,
  conflict = false,
}: {
  version?: string | null;
  score?: number | null;
  kev?: boolean;
  internet?: boolean;
  critical?: boolean;
  followingOnly?: boolean;
  differentPlatform?: boolean;
  conflict?: boolean;
}) {
  const impact = followingOnly
    ? "none"
    : conflict
      ? "possible"
      : differentPlatform
        ? "excluded"
        : !version ||
            !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)
          ? "possible"
          : /^4\.2\.[0-3]$/.test(version)
            ? "affected"
            : "excluded";
  const n = score ?? -1;
  const priority =
    impact === "affected"
      ? kev || (n >= 9 && (internet || critical))
        ? "urgent"
        : n >= 7 || critical
          ? "high"
          : "review"
      : impact === "possible"
        ? kev || n >= 9
          ? "check"
          : "review"
        : "info";
  return { impact, priority } as const;
}
export function quiet(hour: number, start: number, end: number) {
  return start > end
    ? hour >= start || hour < end
    : hour >= start && hour < end;
}
export const fresh = () => ({
  intro: true,
  units: [] as Unit[],
  second: false,
  patch: false,
  scenario: "normal" as
    | "normal"
    | "outage"
    | "conflicting"
    | "workaround_only"
    | "unverified"
    | "wont_fix"
    | "withdrawn",
  kev: false,
  now: Date.parse("2026-01-01T12:00:00Z"),
  watch: false,
  follow: false,
  follows: [] as string[],
  saved: [] as number[],
  events: [] as {
    key: string;
    exploitation?: boolean;
    id: number;
    read: boolean;
    until: number;
  }[],
  en: false,
  light: false,
  mode: 0,
  solutions: true,
  generalMinCvss: null as number | null,
  verifyCritical: true,
  activeExploitation: false,
  exploitationSeen: false,
  bypass: false,
  start: 22,
  end: 7,
});
export type State = ReturnType<typeof fresh>;
export function evaluate(a: State, u: Unit, id: number) {
  const second = id === 2;
  // The demo events are about the sample gateway only.
  if (u.product) return { impact: "none", priority: "info" } as const;
  if (second && a.scenario === "withdrawn")
    return { impact: "none", priority: "info" } as const;
  return decide({
    ...u,
    score: second ? 9.4 : null,
    kev: second && a.kev,
    conflict: second && a.scenario === "conflicting",
  });
}
export function active(a: State, u: Unit, id: number) {
  const f = u.findings?.[id];
  return (
    evaluate(a, u, id).priority !== "info" &&
    (!f || (f.status === "deferred" && (f.until ?? 0) <= a.now))
  );
}
export function change(old: State, edit: Partial<State>) {
  const next = { ...old, ...edit };
  if (!next.second) return next;
  const risk = (a: State) =>
    ["urgent", "high", "check", "review"].find((p) =>
      a.units.some(
        (u) => !u.muted && active(a, u, 2) && evaluate(a, u, 2).priority === p,
      ),
    );
  const p = risk(next);
  const withdrawn = next.scenario === "withdrawn";
  if (old.units.length && !next.units.length) next.watch = false;
  const confirmed = next.kev && !withdrawn && next.activeExploitation;
  const firstConfirmation =
    confirmed && !old.exploitationSeen && (!old.second || !old.kev);
  if (next.kev && !withdrawn) next.exploitationSeen = true;
  next.events = next.events.filter(
    (e) =>
      e.read ||
      (!withdrawn &&
        (e.key === "exploited"
          ? confirmed
          : e.key === "general"
            ? qualifies(9.4, next.generalMinCvss) && !p
            : e.key === "patch"
              ? next.patch && (next.watch || !!p)
              : e.key === p)),
  );
  function add(key: string) {
    if (!next.events.some((e) => e.key === key))
      next.events = [{ key, id: 2, read: false, until: 0 }, ...next.events];
  }
  if (!withdrawn && old.second && !old.patch && next.patch && (next.watch || p))
    add("patch");
  if (!old.second && !withdrawn && !p && qualifies(9.4, next.generalMinCvss))
    add("general");
  const reminder = next.units.some((u) => {
    const until = u.findings?.[2]?.until;
    return (
      !u.muted &&
      until &&
      until > old.now &&
      until <= next.now &&
      active(next, u, 2)
    );
  });
  if (
    p &&
    (!old.second || (p === "urgent" && risk(old) !== "urgent") || reminder)
  ) {
    if (reminder) next.events = next.events.filter((e) => e.key !== p);
    add(p);
  }
  if (firstConfirmation) {
    const existing = next.events.find((e) => e.id === 2 && e.key !== "patch");
    if (existing) {
      next.events = next.events.map((e) =>
        e === existing
          ? { ...e, exploitation: true, read: false, until: 0 }
          : e,
      );
    } else add("exploited");
  }
  return next;
}
export const record = (
  id: number,
  patched: boolean,
  en: boolean,
  scenario: State["scenario"] = "normal",
  kev = false,
): S["Cve"] => {
  const base = require("../../contracts/fixtures/cve.json") as S["Cve"];
  return {
    ...base,
    publishedAt: id === 1 ? "2025-12-31T12:00:00Z" : base.publishedAt,
    kev: id === 2 && kev ? true : null,
    status: id === 2 && scenario === "withdrawn" ? "withdrawn" : "published",
    sources: base.sources.map((s) => ({
      ...s,
      available: scenario !== "outage",
    })),
    cveId: id === 2 ? base.cveId : "CVE-2099-1001",
    title:
      id === 2
        ? en
          ? "Session exposure"
          : "Oturum bilgilerinin açığa çıkması"
        : en
          ? "Service disruption"
          : "Hizmet kesintisi",
    summary:
      id === 2
        ? en
          ? "Session data could be exposed."
          : "Oturum verileri yetkisiz kişilerce görülebilir."
        : en
          ? "The gateway may stop responding."
          : "Ağ geçidi yanıt vermeyi durdurabilir.",
    cvss: id === 2 ? base.cvss : [],
    remediation:
      id === 2 && scenario !== "normal" && scenario !== "outage"
        ? {
            ...base.remediation,
            status: scenario,
            sourceRefs: ["demo"],
            workarounds:
              scenario === "workaround_only"
                ? [
                    en
                      ? "Temporarily disable the affected feature."
                      : "Etkilenen özelliği geçici olarak kapat.",
                  ]
                : [],
          }
        : id === 2 && patched
          ? {
              ...base.remediation,
              status: "fixed",
              fixedVersions: ["4.2.4"],
              steps: [
                en
                  ? "Back up and update to 4.2.4."
                  : "Yedek al ve 4.2.4 sürümüne güncelle.",
              ],
              verification: [
                en
                  ? "Check version in About."
                  : "Hakkında ekranında sürümü kontrol et.",
              ],
              sourceRefs: ["demo"],
            }
          : base.remediation,
  };
};
export function rank(a: State, id: number) {
  const impacts = a.units
    .filter((u) => active(a, u, id))
    .map((u) => evaluate(a, u, id).impact);
  return impacts.includes("affected")
    ? 0
    : impacts.includes("possible")
      ? 1
      : 2;
}
export function delivery(a: State, key: string) {
  if (a.mode === 3) return "off";
  if (key === "general" && !qualifies(9.4, a.generalMinCvss)) return "off";
  const exploitation =
    a.activeExploitation &&
    a.kev &&
    a.scenario !== "withdrawn" &&
    (key === "exploited" ||
      a.events.some((e) => e.key === key && e.exploitation));
  if (key === "exploited" && !exploitation) return "off";
  const general = key !== "patch" && qualifies(9.4, a.generalMinCvss);
  const verify =
    key === "check" &&
    a.verifyCritical &&
    a.units.some((u) => !u.muted && !u.version && active(a, u, 2));
  if (
    !exploitation &&
    !general &&
    !verify &&
    (key === "patch"
      ? !a.watch || !a.solutions
      : a.mode === 1
        ? key !== "urgent"
        : a.mode === 0 && !["urgent", "high"].includes(key))
  )
    return "off";
  if (a.mode === 2) return "digest";
  return quiet(new Date(a.now).getHours(), a.start, a.end) &&
    !(a.bypass && key === "urgent")
    ? "later"
    : "now";
}

type Flaw = {
  id: string;
  title: [string, string];
  from: string;
  /** Without it no release fixes the flaw. */
  before?: string;
  score: number;
  exploited?: boolean;
};
/** Real product names with invented records, for links from another app. */
const shelves: {
  id: string;
  vendor: string;
  versions: string[];
  flaws: Flaw[];
}[] = [
  {
    id: "nginx",
    vendor: "F5",
    versions: ["1.20.1", "1.20.0", "1.18.10", "1.18.0", "1.16.0"],
    flaws: [
      {
        id: "CVE-2099-2001",
        title: ["Bellek taşması", "Memory overflow"],
        from: "1.16.0",
        before: "1.18.10",
        score: 9.8,
        exploited: true,
      },
      {
        id: "CVE-2099-2002",
        title: ["İstek ayrıştırma hatası", "Request parsing flaw"],
        from: "0",
        before: "1.20.1",
        score: 7.5,
      },
      {
        id: "CVE-2099-2003",
        title: ["Günlük bilgisinin sızması", "Log disclosure"],
        from: "0",
        before: "1.18.0",
        score: 5.3,
      },
      {
        id: "CVE-2099-2004",
        title: ["Yavaş istekle hizmet kesintisi", "Slow request denial"],
        from: "0",
        score: 4.3,
      },
    ],
  },
  {
    id: "openssh",
    vendor: "OpenBSD",
    versions: ["9.7p1", "9.6p1", "9.5p1"],
    flaws: [
      {
        id: "CVE-2099-2011",
        title: ["Oturum açma yarış durumu", "Sign-in race condition"],
        from: "8.5",
        before: "9.7",
        score: 8.1,
      },
      {
        id: "CVE-2099-2012",
        title: ["Anahtar aracısı hatası", "Key agent flaw"],
        from: "0",
        before: "9.6",
        score: 6.5,
      },
    ],
  },
  {
    id: "wordpress",
    vendor: "WordPress",
    versions: ["6.5", "6.4.3", "6.4.2"],
    flaws: [
      {
        id: "CVE-2099-2021",
        title: ["Yetkisiz içerik değiştirme", "Unauthorized content change"],
        from: "0",
        before: "6.5",
        score: 8.8,
      },
      {
        id: "CVE-2099-2022",
        title: ["Yorumda betik çalıştırma", "Script in a comment"],
        from: "6.0",
        before: "6.4.3",
        score: 5.4,
      },
    ],
  },
];
/** Negative when a is older. 9.6p1 counts as 9.6; null when one is no version number. */
export function compare(a: string, b: string): number | null {
  const [x, y] = [a, b].map((v) =>
    /^\d+(\.\d+)*(p\d+)?$/.test(v)
      ? v.replace(/p\d+$/, "").split(".").map(Number)
      : null,
  );
  if (!x || !y) return null;
  for (let i = 0; i < Math.max(x.length, y.length); i++)
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}
export const versionsOf = (id: string) =>
  shelves.find((s) => "demo-" + s.id === id)?.versions ?? [];
/** Stands in for the server behind a link. */
export function shelf(en: boolean): Source {
  const base = require("../../contracts/fixtures/cve.json") as S["Cve"];
  const products = shelves.map((s) => ({
    id: "demo-" + s.id,
    name: known(s.id)!.name,
    vendorId: "demo-" + letters(s.vendor),
    vendorName: s.vendor,
    cveCount: s.flaws.length,
  }));
  return {
    find: async ({ q = "", cpe }) =>
      products.filter((p, i) =>
        cpe
          ? (cpe + ":").startsWith(known(shelves[i].id)!.cpe + ":")
          : letters(q) && letters(p.vendorName + p.name).includes(letters(q)),
      ),
    affecting: async (id, { version }) => {
      const at = products.findIndex((p) => p.id === id);
      if (at < 0) throw Error("404 not_found");
      const items = shelves[at].flaws
        .map((f) => {
          const start = version ? compare(version, f.from) : null;
          const end = version && f.before ? compare(version, f.before) : -1;
          const impact =
            start === null || end === null
              ? ("possible" as const)
              : start >= 0 && end < 0
                ? ("affected" as const)
                : null;
          return { f, impact };
        })
        .flatMap(({ f, impact }) =>
          impact
            ? [
                {
                  impact,
                  exploited: !!f.exploited,
                  reasons: [],
                  cve: {
                    ...base,
                    cveId: f.id,
                    title: "DEMO · " + f.title[+en],
                    summary: en
                      ? "Invented record for the demo."
                      : "Demo için uydurulmuş kayıt.",
                    kev: f.exploited ? true : null,
                    cvss: [{ ...base.cvss[0], score: f.score }],
                    products: [
                      {
                        ...base.products[0],
                        productId: id,
                        productName: products[at].name,
                        fromInclusive: f.from,
                        untilExclusive: f.before ?? "",
                      },
                    ],
                    remediation: f.before
                      ? {
                          ...base.remediation,
                          status: "fixed" as const,
                          fixedVersions: [f.before],
                          steps: [
                            en
                              ? "Update to " + f.before + "."
                              : f.before + " sürümüne güncelle.",
                          ],
                          sourceRefs: ["demo"],
                        }
                      : base.remediation,
                    matches: [] as [],
                  },
                },
              ]
            : [],
        );
      const count = (kind: string) =>
        items.filter((i) => i.impact === kind).length;
      return {
        product: products[at],
        version: version ?? null,
        affected: count("affected"),
        possible: count("possible"),
        items,
        nextCursor: null,
        asOf: "2026-01-01T12:00:00Z",
      };
    },
  };
}
