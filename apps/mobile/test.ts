import { test } from "node:test";
import assert from "node:assert/strict";
import Ajv from "ajv/dist/2020";
import formats from "ajv-formats";
import fs from "node:fs";
import { change, decide, fresh, quiet, record } from "./demo";
const read = (name: string) =>
  JSON.parse(fs.readFileSync("../../contracts/" + name, "utf8"));
for (const [input, impact, priority] of read("rules.json"))
  test(JSON.stringify(input), () =>
    assert.deepEqual(decide(input), { impact, priority }),
  );
test("OpenAPI example and demo", () => {
  const spec = read("openapi.yaml");
  const validate = formats(new Ajv({ strict: false })).compile({
    components: spec.components,
    $ref: "#/components/schemas/Cve",
  });
  for (const data of [
    spec.paths["/v1/cves/{cveId}"].get.responses[200].content[
      "application/json"
    ].example,
    record(1, false, false),
    record(2, true, true),
  ])
    assert.ok(validate(data), JSON.stringify(validate.errors));
  const invalid = record(2, true, false);
  invalid.remediation.sourceRefs = [];
  assert.ok(!validate(invalid));
});
test("offline sequence", () => {
  const unit = {
    id: 1,
    internet: false,
    critical: false,
    muted: false,
    version: "",
  };
  let a = change(fresh(), { units: [unit] });
  a = change(JSON.parse(JSON.stringify(a)), { second: true });
  assert.equal(a.events[0].key, "check");
  a = change(a, {
    units: [{ ...unit, internet: true, version: "4.2.1" }],
    watch: true,
  });
  assert.equal(a.events[0].key, "urgent");
  a = change(change(a, { patch: true }), { patch: true });
  assert.equal(a.events.filter((e) => e.key === "patch").length, 1);
  assert.equal(a.units[0].version, "4.2.1");
  assert.equal(fresh().events.length, 0);
  assert.equal(change(a, { units: [], watch: false }).events.length, 0);
});
test("quiet hours", () =>
  assert.deepEqual(
    [21, 22, 0, 7].map((h) => quiet(h, 22, 7)),
    [false, true, true, false],
  ));
import { Api } from "./api";
for (const code of [401, 403, 404, 409, 422, 429, 500])
  test("HTTP " + code, async (t) => {
    t.mock.method(
      globalThis,
      "fetch",
      async () => new Response("{}", { status: code }),
    );
    const api = new Api(
      "https://example.invalid",
      async () => ({
        refreshToken: "test",
        accessToken: "test",
        expiresAt: "",
      }),
      async () => {},
    );
    await assert.rejects(api.list(), new RegExp(String(code)));
  });
import { rank, delivery, active } from "./demo";
test("Every JSON request and response example matches OpenAPI", () => {
  const spec = read("openapi.yaml");
  const ajv = formats(new Ajv({ strict: false }));
  const cache = new Map();
  let count = 0;
  for (const ops of Object.values<any>(spec.paths))
    for (const op of Object.values<any>(ops)) {
      count++;
      for (const item of [op.requestBody, ...Object.values(op.responses)]) {
        const media = item?.content?.["application/json"];
        if (!media) continue;
        const key = JSON.stringify(media.schema);
        if (!cache.has(key))
          cache.set(
            key,
            ajv.compile({ components: spec.components, ...media.schema }),
          );
        const check = cache.get(key);
        assert.ok(check(media.example), key + JSON.stringify(check.errors));
      }
    }
  assert.equal(count, 47);
});
const unit = { id: 1, version: "4.2.1", muted: false };
test("rank, muted units, per-installation findings and reminder", () => {
  let a = change(fresh(), { units: [unit] });
  a = change(a, { second: true });
  assert.equal(rank(a, 2), 0);
  assert.equal(rank(change(a, { units: [{ ...unit, version: "" }] }), 2), 1);
  assert.equal(
    rank(change(a, { units: [{ ...unit, version: "4.2.4" }] }), 2),
    2,
  );
  assert.deepEqual(change(a, { units: [{ ...unit, muted: true }] }).events, []);
  const deferred = {
    ...unit,
    findings: {
      2: { status: "deferred" as const, at: a.now, until: a.now + 3600000 },
    },
  };
  a = change(a, { units: [deferred] });
  assert.ok(active(a, deferred, 1));
  assert.equal(a.events.length, 0);
  assert.equal(
    change(a, { units: [deferred, { ...unit, id: 2 }] }).units.filter((u) =>
      active(a, u, 2),
    ).length,
    1,
  );
  a = change(a, { now: a.now + 3600000 });
  assert.equal(a.events.length, 1);
  assert.equal(change(a, { scenario: "withdrawn" }).events.length, 0);
});
test("notification defaults and overrides", () => {
  const a = { ...fresh(), start: 0, end: 0, watch: true };
  assert.deepEqual(
    ["urgent", "high", "check", "review", "patch"].map((k) => delivery(a, k)),
    ["now", "now", "off", "off", "now"],
  );
  assert.equal(delivery({ ...a, solutions: false }, "patch"), "off");
  assert.equal(delivery({ ...a, mode: 3 }, "patch"), "off");
  assert.equal(delivery({ ...a, mode: 4 }, "review"), "now");
  assert.equal(delivery({ ...a, mode: 2 }, "urgent"), "digest");
});
test("source scenarios", () => {
  const spec = read("openapi.yaml");
  const check = formats(new Ajv({ strict: false })).compile({
    components: spec.components,
    $ref: "#/components/schemas/Cve",
  });
  for (const scenario of [
    "normal",
    "unverified",
    "workaround_only",
    "conflicting",
    "wont_fix",
    "withdrawn",
    "outage",
  ] as const) {
    const c = record(2, false, false, scenario);
    assert.ok(check(c), JSON.stringify(check.errors));
    assert.equal(c.sources[0].available, scenario !== "outage");
  }
});
test("parallel 401 refresh once and reuse creation key", async (t) => {
  let session: Sess | null = {
    accessToken: "a",
    refreshToken: "b",
    expiresAt: "",
  };
  type Sess = NonNullable<Awaited<ReturnType<typeof loadSession>>>;
  async function loadSession(): Promise<
    import("./generated").components["schemas"]["Session"] | null
  > {
    return session;
  }
  const api = new Api("https://example.invalid", loadSession, async (s) => {
    session = s;
  });
  let refresh = 0;
  t.mock.method(globalThis, "fetch", async (url: string, opts: any) => {
    if (url.endsWith("refresh")) {
      refresh++;
      return Response.json({
        accessToken: "next",
        refreshToken: "new",
        expiresAt: "",
      });
    }
    assert.equal(opts.headers["Idempotency-Key"], "test-id");
    return opts.headers.Authorization === "Bearer next"
      ? Response.json({})
      : new Response("{}", { status: 401 });
  });
  await Promise.all(
    [1, 2].map(() =>
      api.subscribe({ kind: "product", targetId: "demo" }, "test-id"),
    ),
  );
  assert.equal(refresh, 1);
});
test("cancel before identity exchange never saves session", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ nonce: "demo" }),
  );
  const api = new Api(
    "https://example.invalid",
    async () => null,
    async () => assert.fail(),
  );
  await assert.rejects(
    api.login("apple", async () => {
      throw Error("cancel");
    }),
    /cancel/,
  );
});
test("account deletion requires fresh proof before DELETE", async (t) => {
  const calls: string[] = [];
  let cleared = false,
    sent: unknown;
  t.mock.method(globalThis, "fetch", async (url: string, opts: any) => {
    calls.push(opts.method + " " + url.split("/v1/")[1]);
    if (url.endsWith("challenge")) return Response.json({ nonce: "n" });
    if (url.endsWith("reauth")) {
      sent = JSON.parse(opts.body);
      return Response.json({ reauthToken: "short" });
    }
    assert.deepEqual(JSON.parse(opts.body), { reauthToken: "short" });
    return new Response(null, { status: 204 });
  });
  const api = new Api(
    "https://example.invalid",
    async () => ({ accessToken: "a", refreshToken: "r", expiresAt: "" }),
    async (session) => {
      cleared = session === null;
    },
  );
  await assert.rejects(
    api.deleteAccount(async () => {
      throw Error("cancel");
    }),
  );
  assert.deepEqual(calls, ["POST auth/challenge"]);
  await api.deleteAccount(async (n) => n + "-proof");
  assert.deepEqual(sent, { nonce: "n", idToken: "n-proof" });
  assert.deepEqual(calls.slice(1), [
    "POST auth/challenge",
    "POST auth/reauth",
    "DELETE me",
  ]);
  assert.ok(cleared);
  // Apple's code travels along so that the server can withdraw our access.
  const proof = { idToken: "t", authorizationCode: "c" };
  await api.deleteAccount(async () => proof);
  assert.deepEqual(sent, { nonce: "n", ...proof });
});
import { parseScore, qualifies } from "./alerts";
test("CVSS decimal input and inclusive boundaries", () => {
  assert.deepEqual(
    ["0", "7,5", "9.4", "10.0", "10.1", "-1", "", "9.45"].map(parseScore),
    [0, 7.5, 9.4, 10, null, null, null, null],
  );
  assert.equal(qualifies(null, 0), false);
  assert.equal(qualifies(0, 0), true);
  assert.equal(qualifies(9.4, 9.5), false);
  assert.equal(qualifies(9.4, 9.4), true);
});
test("general alerts without inventory, opt-in, no backlog", () => {
  const base = { ...fresh(), start: 0, end: 0 };
  assert.equal(change(base, { second: true }).events.length, 0);
  assert.equal(
    change({ ...base, generalMinCvss: 9.5 }, { second: true }).events.length,
    0,
  );
  const a = change({ ...base, generalMinCvss: 9.4 }, { second: true });
  assert.deepEqual(
    a.events.map((e) => e.key),
    ["general"],
  );
  assert.equal(delivery(a, "general"), "now");
  assert.equal(delivery({ ...a, mode: 3 }, "general"), "off");
  assert.equal(change(a, { generalMinCvss: null }).events.length, 0);
  assert.equal(
    change({ ...base, second: true }, { generalMinCvss: 0 }).events.length,
    0,
  );
});
test("one critical version check across installations and overlapping general alerts", () => {
  const base = {
    ...fresh(),
    start: 0,
    end: 0,
    units: [
      { ...unit, version: "" },
      { ...unit, id: 2, version: "" },
    ],
  };
  const a = change(base, { second: true });
  assert.equal(delivery(a, "check"), "now");
  assert.equal(delivery({ ...a, verifyCritical: false }, "check"), "off");
  const merged = change({ ...base, generalMinCvss: 7 }, { second: true });
  assert.deepEqual(
    change(JSON.parse(JSON.stringify(merged)), { second: true }).events.map(
      (e) => e.key,
    ),
    ["check"],
  );
  assert.equal(delivery({ ...a, mode: 3 }, "check"), "off");
});
test("public feed never loads or transmits a session", async (t) => {
  const api = new Api(
    "https://example.invalid",
    async () => assert.fail(),
    async () => assert.fail(),
  );
  t.mock.method(globalThis, "fetch", async (url: string, opts: any) => {
    assert.equal(
      url,
      "https://example.invalid/v1/public/cves?q=a%26b&cursor=x%2Fy",
    );
    assert.equal(opts.headers.Authorization, undefined);
    return Response.json({ items: [] });
  });
  await api.publicFeed("a&b", "x/y");
});
test("public schema rejects account-specific matches", () => {
  const spec = read("openapi.yaml");
  const op = spec.paths["/v1/public/cves"].get;
  assert.deepEqual(op.security, []);
  const schema = spec.components.schemas.PublicCve;
  assert.equal(schema.properties.matches.maxItems, 0);
  assert.equal(
    spec.components.schemas.Cve.properties.matches.maxItems,
    undefined,
  );
});
test("confirmed exploitation works independently of score and inventory", () => {
  const base = {
    ...fresh(),
    second: true,
    activeExploitation: true,
    start: 0,
    end: 0,
  };
  for (const generalMinCvss of [null, 10]) {
    const a = change({ ...base, generalMinCvss }, { kev: true });
    assert.equal(a.events.length, 1);
    assert.equal(a.events[0].key, "exploited");
    assert.equal(delivery(a, "exploited"), "now");
    assert.equal(delivery({ ...a, mode: 3 }, "exploited"), "off");
    assert.equal(delivery({ ...a, mode: 2 }, "exploited"), "digest");
    assert.equal(change(a, { activeExploitation: false }).events.length, 0);
    assert.equal(change(a, { scenario: "withdrawn" }).events.length, 0);
  }
});
test("no retrospective or duplicate exploitation alerts", () => {
  const base = { ...fresh(), second: true };
  const a = change(base, { kev: true });
  assert.equal(a.events.length, 0);
  assert.equal(change(a, { activeExploitation: true }).events.length, 0);
  const b = change({ ...base, activeExploitation: true }, { kev: true });
  assert.equal(
    change(JSON.parse(JSON.stringify(b)), { kev: true }).events.length,
    1,
  );
  assert.equal(
    change(change(b, { kev: false }), { kev: true }).events.length,
    0,
  );
});
test("merge simultaneous personal, score and exploitation signals", () => {
  for (const units of [[], [unit], [{ ...unit, version: "" }]]) {
    const a = change(
      { ...fresh(), units, activeExploitation: true, generalMinCvss: 7 },
      { second: true, kev: true },
    );
    assert.equal(a.events.length, 1);
    assert.equal(a.events[0].exploitation, true);
  }
});
import { publicSnapshot, restorePublic } from "./publicCache";
test("public snapshot discards cursors and unexpected account data", () => {
  const c = { ...record(1, false, false), account: "private" };
  const page = publicSnapshot({
    items: [c],
    nextCursor: "private",
    asOf: c.publishedAt,
  });
  assert.equal(JSON.stringify(page).includes("private"), false);
  assert.deepEqual(restorePublic(JSON.stringify(page)), page);
});
test("reject personalized or damaged cached pages", () => {
  const c = record(2, true, false);
  assert.equal(
    restorePublic(
      JSON.stringify({ asOf: c.publishedAt, items: [{ ...c, matches: [{}] }] }),
    ),
    null,
  );
  assert.equal(restorePublic("{"), null);
});
import {
  matching,
  ordered,
  parseCount,
  percent,
  productNames,
  totals,
  upgraded,
} from "./planning";
test("plan progress", () => {
  const base =
    read("openapi.yaml").paths["/v1/plans"].post.responses[200].content[
      "application/json"
    ].example;
  const plans = [
    { ...base, id: "a", priority: "high" },
    { ...base, id: "b", priority: "urgent", fixed: 8, productId: "other" },
    ...["2026-01-02T00:00:00Z", "2026-01-03T00:00:00Z"].map((at, i) => ({
      ...base,
      id: "d" + i,
      status: "done",
      fixed: 8,
      completedAt: at,
      newVersion: "4.2.4",
      newVersionCveCount: 1,
    })),
  ];
  const { todo, done } = ordered(plans);
  assert.deepEqual(
    [...todo, ...done].map((p) => p.id),
    ["b", "a", "d1", "d0"],
  );
  assert.deepEqual(
    upgraded(done).map((p) => p.id),
    ["d1"],
  );
  const sum = totals(plans);
  assert.deepEqual(
    [sum.fixed, sum.all, sum.waiting, sum.urgent],
    [27, 32, 1, 1],
  );
  assert.equal(sum.products.length, 2);
  assert.equal(percent(199, 200), 99);
  assert.equal(percent(0, 0), 0);
  assert.deepEqual(
    ["8", " 8 ", "0", "-1", "1.5", "100001", "", "x"].map(parseCount),
    [8, 8, null, null, null, null, null, null],
  );
});
test("a record names its products, the person's own first", () => {
  const range = { fromInclusive: "", untilExclusive: "", platform: "" };
  const products = ["A", "A", "B", "C"].map((name) => ({
    ...range,
    productId: name.toLowerCase(),
    productName: name,
  }));
  assert.equal(productNames({ products }), "A, B +1");
  assert.equal(productNames({ products }, ["c"]), "C, A +1");
  assert.equal(productNames({ products: products.slice(0, 2) }), "A");
  assert.equal(productNames({ products: [] }), "");
});

import { affectedVersions, everything, feedPath, filterCount } from "./feed";
test("the feed asks only for what its tab can show", () => {
  assert.equal(feedPath(everything), "cves?sort=published");
  const mine = {
    ...everything,
    mine: true,
    exploited: false,
    q: " a&b ",
    picks: ["scope=following", "fixStatus=fixed"],
    since: "2026-01-01",
  };
  assert.equal(
    feedPath(mine),
    "cves?sort=personal&scope=personal&q=a%26b&exploited=false&fixStatus=fixed&since=2026-01-01T00%3A00%3A00.000Z",
  );
  assert.equal(filterCount(mine), 3);
  assert.equal(
    feedPath({ ...mine, mine: false, sort: "cve", exploited: null, q: "" }),
    "cves?sort=cve&scope=following&fixStatus=fixed&since=2026-01-01T00%3A00%3A00.000Z",
  );
});
test("a card names the affected versions", () => {
  const range = (name: string, from: string, until: string, last?: string) => ({
    productId: name.toLowerCase(),
    productName: name,
    fromInclusive: from,
    untilExclusive: until,
    untilInclusive: last,
    platform: "",
  });
  const php = [
    range("PHP", "", "8.2.37"),
    range("PHP", "8.3.0", "8.3.38"),
    range("PHP", "8.6.0", "", "8.6.0"),
  ];
  assert.equal(
    affectedVersions({ products: php }, false),
    "8.2.37 öncesi, 8.3.0 – 8.3.38 öncesi, 8.6.0",
  );
  const products = [range("Gate", "1", ""), ...php, range("Third", "", "")];
  assert.equal(
    affectedVersions({ products }, true, ["php"], { products: 2, ranges: 1 }),
    "PHP: before 8.2.37 +2\nGate: 1 and later",
  );
  assert.equal(affectedVersions({ products: [range("A", "", "")] }, false), "");
});
test("typing narrows the version list", () => {
  const versions = ["18.3.1", "8.30.0", "8.3.2", "8.3.1", "v7.0"];
  assert.deepEqual(matching(versions, ""), versions);
  assert.deepEqual(matching(versions, " 8.3."), ["8.3.2", "8.3.1"]);
  assert.deepEqual(matching(versions, "v7"), ["v7.0"]);
  assert.deepEqual(matching(versions, "3.1"), ["18.3.1", "8.3.1"]);
  assert.deepEqual(matching(versions, "9"), []);
});
import { explain } from "./failure";
import {
  known,
  locate,
  parseIncele,
  shown,
  versionOf,
  type Incele,
} from "./incele";
import { compare, shelf } from "./demo";
const link = (query: string) => parseIncele("vulnemobil://incele?" + query);
const good = (query: string) => {
  const found = link(query);
  assert.ok(found.ok, query);
  return found as Incele;
};
test("Links as docs/ANYANY.md shows them", () => {
  assert.deepEqual(good("v=1&urun=nginx&surum=1.18.0&kaynak=anyany"), {
    ok: true,
    v: "1",
    urun: "nginx",
    surum: "1.18.0",
    kaynak: "anyany",
  });
  const ssh = good("v=1&urun=openssh&surum=9.6p1&dagitim=ubuntu&kaynak=anyany");
  assert.deepEqual([ssh.surum, ssh.dagitim], ["9.6p1", "ubuntu"]);
  assert.equal(good("v=1&urun=wordpress&kaynak=anyany").surum, undefined);
  assert.equal(good("urun=nginx").v, "1");
  assert.equal(good("v=1.4&urun=nginx").v, "1.4");
  assert.equal(good("urun=%20nginx%20&surum=").urun, "nginx");
  assert.equal(good("urun=Apache+HTTP%20Server").urun, "Apache HTTP Server");
  assert.equal(good("urun=nginx&surum=1.0%2Bdeb~1").surum, "1.0+deb~1");
  assert.equal(good("urun=nginx&ip=10.0.0.1&banner=<x>").urun, "nginx");
  assert.ok(!("ip" in good("urun=nginx&ip=10.0.0.1")));
  assert.ok(parseIncele("VULNEMOBIL://incele/?urun=nginx").ok);
});
test("Links that cannot be read", () => {
  for (const query of [
    "",
    "v=1",
    "urun=",
    "urun=" + "a".repeat(65),
    "urun=<script>",
    "urun=%3Cscript%3E",
    "urun=..%2F..%2Fetc%00",
    "urun=../",
    "urun=nginx/../x",
    "urun=nginx%00",
    "urun=nginx%0A",
    "urun=nginx%0D%0Aroot",
    "urun=nginx\nroot",
    "urun=%252e%252e",
    "urun=nginx%2520plus",
    "urun=%",
    "urun=%FF",
    "urun=nginx&urun=apache",
    "urun=ngіnx", // a Cyrillic letter
    "urun=nginx&surum=" + "1".repeat(33),
    "urun=nginx&surum=1.0 beta",
    "urun=nginx&dagitim=ubuntu_22",
    "urun=nginx&cpe=cpe:/a:f5:nginx",
    "urun=nginx&cpe=cpe:2.3:" + "a".repeat(250),
    "urun=nginx&kaynak=<b>",
    "v=x&urun=nginx",
  ])
    assert.deepEqual(link(query), { ok: false, sebep: "okunamadi" }, query);
  for (const url of [
    "vulnemobil://baska?urun=nginx",
    "vulnemobil://inceleme?urun=nginx",
    "https://incele?urun=nginx",
    "vulnemobil://incele?urun=nginx&x=" + "a".repeat(2048),
  ])
    assert.ok(!parseIncele(url).ok, url);
  // A later format may allow more, so its fields are not judged.
  assert.deepEqual(link("v=2&urun=<yeni>"), { ok: false, sebep: "surum_yeni" });
});
test("The version inside a CPE counts when the link has no other", () => {
  const cpe = "cpe=cpe:2.3:a:f5:nginx:1.18.0:*:*:*:*:*:*:*";
  assert.equal(versionOf(good("urun=nginx&" + cpe)), "1.18.0");
  assert.equal(versionOf(good("urun=nginx&surum=1.20.0&" + cpe)), "1.20.0");
  assert.equal(
    versionOf(good("urun=nginx&cpe=cpe:2.3:a:f5:nginx:*:*")),
    undefined,
  );
});
test("The shared product list", () => {
  const { version, products } = read("anyany-products.json");
  assert.equal(version, 1);
  assert.equal(products.length, 40);
  const names = new Map<string, string>();
  for (const p of products) {
    assert.deepEqual(Object.keys(p), ["id", "name", "aliases", "cpe"]);
    assert.ok(p.aliases.includes(p.id));
    assert.match(p.cpe, /^(cpe:2\.3:[ao]:[^:]+:[^:]+)?$/);
    for (const name of [p.id, p.name, ...p.aliases]) {
      assert.ok(good("urun=" + encodeURIComponent(name)));
      // No name may lead to two products.
      assert.equal(known(name)?.id, p.id, name);
      names.set(name, p.id);
    }
  }
  assert.equal(known("OpenResty")?.id, "nginx");
  assert.equal(known("bilinmeyen"), undefined);
});
test("A link finds its product by CPE, then by name", async () => {
  const asked: object[] = [];
  const item = (id: string, name: string) => ({ id, name, vendorId: "v" });
  const find =
    (answers: Record<string, ReturnType<typeof item>[]>) =>
    async (ask: { q?: string; cpe?: string }) => {
      asked.push(ask);
      return answers[ask.cpe ?? ask.q!] ?? [];
    };
  const cpe = "cpe:2.3:a:f5:nginx";
  const one = [item("1", "NGINX Open Source")];
  const own = "cpe:2.3:a:acme:nginx:1:*";
  assert.deepEqual(
    await locate(good("urun=nginx&cpe=" + own), find({ [own]: one })),
    { sure: true, items: one },
  );
  assert.deepEqual(asked, [{ cpe: own }]);
  assert.ok((await locate(good("urun=nginx"), find({ [cpe]: one }))).sure);
  // A namesake is offered, not opened, when the catalog lacks the listed CPE.
  assert.deepEqual(
    await locate(good("urun=nginx"), find({ nginx: [item("2", "nginx")] })),
    { sure: false, items: [item("2", "nginx")] },
  );
  const acme = [item("3", "Acme"), item("4", "Acme Tools")];
  assert.deepEqual(await locate(good("urun=acme"), find({ acme })), {
    sure: true,
    items: [acme[0]],
  });
  assert.deepEqual(
    await locate(good("urun=microsoft-rdp"), find({ rdp: acme })),
    { sure: false, items: [] },
  );
  assert.equal(
    (await locate(good("urun=ac-me"), find({ "ac-me": acme }))).sure,
    true,
  );
  assert.deepEqual(await locate(good("urun=yok"), find({})), {
    sure: false,
    items: [],
  });
  const refuse = (code: string) => async (ask: { cpe?: string }) => {
    if (ask.cpe) throw Error(code);
    return one;
  };
  assert.equal(
    (await locate(good("urun=nginx"), refuse("422 validation"))).items.length,
    1,
  );
  await assert.rejects(locate(good("urun=nginx"), refuse("500 x")));
});
test("Version order and the demo catalog", async () => {
  assert.ok(compare("9.6p1", "9.7")! < 0);
  assert.ok(compare("1.18.0", "1.18.10")! < 0);
  assert.equal(compare("9.6p1", "9.6"), 0);
  assert.equal(compare("1.18", "1.18.0"), 0);
  assert.equal(compare("elma", "1"), null);
  const demo = shelf(false);
  const ids = async (id: string, version?: string) =>
    (await demo.affecting(id, { version })).items.map((i) => i.cve.cveId);
  assert.deepEqual(await ids("demo-nginx", "1.18.0"), [
    "CVE-2099-2001",
    "CVE-2099-2002",
    "CVE-2099-2004",
  ]);
  assert.deepEqual(await ids("demo-openssh", "9.6p1"), ["CVE-2099-2011"]);
  assert.equal((await ids("demo-wordpress")).length, 2);
  const spec = read("openapi.yaml");
  const validate = formats(new Ajv({ strict: false })).compile({
    components: spec.components,
    $ref: "#/components/schemas/ProductVulnerabilities",
  });
  for (const id of ["demo-nginx", "demo-openssh", "demo-wordpress"])
    assert.ok(
      validate(await demo.affecting(id, { version: "1.18.0" })),
      JSON.stringify(validate.errors),
    );
});
test("The title shows the name of a listed product and any other name as sent", () => {
  assert.equal(shown("jquery"), "jQuery");
  assert.equal(shown("microsoft-iis"), "Microsoft IIS");
  assert.equal(shown("F5 BIG-IP"), "F5 BIG-IP");
  // An alias can be a product of its own.
  assert.equal(shown("openresty"), "openresty");
});
test("A failed request names its cause", () => {
  const say = (e: unknown) => explain(e, false, "vm.example");
  assert.match(say(TypeError("Network request failed")), /ulaşılamıyor: vm/);
  assert.match(say(Error("404 not_found")), /henüz desteklemiyor/);
  assert.match(say(Error("429 rate_limited")), /çok fazla istek/);
  assert.match(say(Error("502 undefined")), /hata oluştu \(502\)/);
  assert.match(say(SyntaxError("<")), /yanıt verdi/);
});
