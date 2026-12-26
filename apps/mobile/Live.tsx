import Guest from "./Guest";
import AlertSettings from "./AlertSettings";
import Plans, { PlanForm } from "./Plans";
import AddForm from "./AddForm";
import LinkScreen from "./LinkScreen";
import { dismiss, useLink } from "./link";
import VersionPicker from "./VersionPicker";
import CveCard, { fixLabels } from "./CveCard";
import {
  everything,
  feedPath,
  filterCount,
  following,
  sortOf,
  sorts,
  usualSort,
  versionRange,
  type View as Shown,
} from "./feed";
import { parseCount, productNames } from "./planning";
import React, { useEffect, useRef, useState } from "react";
import { Alert, View, Linking } from "react-native";
import { randomUUID } from "expo-crypto";
import { Api, type Proof } from "./api";
import {
  hear,
  observe,
  permission,
  register,
  unasked,
  unregister,
} from "./push";
import { sounds } from "./sounds";
import { canceled } from "./trial";
import Storage from "@react-native-async-storage/async-storage";
import type { components } from "./generated";
import Legal from "./Legal";
import { Laptop, Lurker, Party, Pop, Scan, Severity } from "./scenes";
import { localTime, theme } from "./ui";
type S = components["schemas"];
const enc = encodeURIComponent;
async function snapshot(api: Api, path: string) {
  const [feed, units, prefs, alerts, stars, interests, plans] =
    await Promise.all([
      api.call<S["CvePage"]>(path),
      api.pages<S["Inventory"]>("inventory"),
      api.preferences(),
      api.call<S["AlertPage"]>("alerts?limit=100"),
      api.pages<S["Bookmark"]>("bookmarks"),
      api.pages<S["Interest"]>("subscriptions"),
      api.pages<S["Plan"]>("plans"),
    ]);
  return { feed, units, prefs, alerts, stars, interests, plans };
}
/** Only for the open record: a product such as Linux has thousands of findings. */
const decisions = (api: Api, cveId: string) =>
  api.pages<S["Finding"]>("findings?cveId=" + enc(cveId));
export default function Live({
  identity,
  api,
  exit,
}: {
  identity: (provider: "apple" | "google", nonce: string) => Promise<Proof>;
  api: Api;
  exit: () => Promise<void>;
}) {
  const waiting = useLink();
  const [offline, showOffline] = useState(false);
  const [data, set] = useState<Awaited<ReturnType<typeof snapshot>>>();
  const [tab, go] = useState(0),
    [detail, open] = useState<S["Cve"]>(),
    [query, search] = useState(""),
    [wanted, seek] = useState(""),
    [catalog, results] = useState<S["Product"][]>([]),
    [edit, editing] = useState<S["Inventory"]>(),
    [affected, declare] = useState<{
      product: { id: string; name: string };
      unit?: S["Inventory"];
    }>(),
    [adding, begin] = useState<{
      id: string;
      name: string;
      vendor?: string;
    }>(),
    [light, toggle] = useState(false),
    [notify, allow] = useState(false),
    [busy, wait] = useState(false),
    [legal, read] = useState(false);
  const [view, look] = useState(everything);
  const [panel, expand] = useState<"" | "sort" | "filter">("");
  const [finished, cheer] = useState(0);
  const [vendor, setVendor] = useState("");
  const [product, setProduct] = useState("");
  const [since, setSince] = useState("");
  const [findings, decide] = useState<S["Finding"][]>([]);
  const lock = useRef(false),
    works = useRef(0),
    alive = useRef(true),
    path = useRef(feedPath(everything));
  const {
    screen,
    text: t,
    button: b,
    field,
    card,
    tabs,
    segments,
    mint,
  } = theme(light);
  const l = (tr: string, en: string) => (api.language === "en" ? en : tr);
  const when = (at: string) => localTime(at, api.language === "en");
  const choices = [
    ...(view.mine
      ? []
      : [[following, l("Takip ettiklerim", "Following")] as const]),
    ["fixStatus=fixed", l("Yama var", "Patched")],
    ["bookmarked=true", l("Kaydettiklerim", "Bookmarks")],
    ["severity=critical", l("Kritik", "Critical")],
  ] as const;
  const exploitation = [
    [null, l("Hepsi", "All")],
    [true, l("İstismar ediliyor", "Being exploited")],
    [false, l("Bilinen istismar yok", "No known exploitation")],
  ] as const;
  const sortLabels = {
    personal: l("Önceliğe göre", "By priority"),
    published: l("Yayın tarihi, en yeni", "Published, newest first"),
    modified: l("Son güncellenen", "Recently updated"),
    cve: l("CVE kodu, en yüksek", "CVE number, highest first"),
    score: l("CVSS puanı, en yüksek", "CVSS score, highest first"),
  };
  const impact = {
    affected: l("Etkileniyor", "Affected"),
    possible: l("Etkilenebilir", "Possibly affected"),
    excluded: l("Etkilenmiyor", "Excluded"),
    none: l("Eşleşme yok", "No match"),
  };
  const priority = {
    urgent: l("Acil", "Urgent"),
    high: l("Yüksek", "High"),
    review: l("İncele", "Review"),
    check: l("Kontrol et", "Check"),
    info: l("Bilgi", "Info"),
  };
  const findingStatus = {
    open: l("Açık", "Open"),
    resolved: l("Giderildi", "Resolved"),
    deferred: l("Ertelendi", "Deferred"),
  };
  const titles = [
    l("Akış", "Feed"),
    l("Envanter", "Inventory"),
    l("Plan", "Plan"),
    l("Uyarılar", "Alerts"),
    l("Hesap", "Account"),
  ];
  async function run(work: () => Promise<unknown>, refresh = true) {
    if (lock.current) return;
    lock.current = true;
    works.current++;
    wait(true);
    try {
      await work();
      if (refresh && alive.current) {
        const next = await snapshot(api, path.current);
        if (alive.current) set(next);
        if (detail && alive.current) {
          const [cve, rows] = await Promise.all([
            api.call<S["Cve"]>("cves/" + enc(detail.cveId)),
            decisions(api, detail.cveId),
          ]);
          if (alive.current) {
            open(cve);
            decide(rows);
          }
        }
      }
    } catch (e) {
      await failed(e);
    } finally {
      lock.current = false;
      if (alive.current) wait(false);
    }
  }
  /** What changed meanwhile, without a message when it fails or an action comes first. */
  async function freshen() {
    if (lock.current) return;
    const before = works.current;
    const next = await snapshot(api, path.current).catch(() => null);
    if (!next || !alive.current || works.current !== before) return;
    set((old) =>
      // Whoever has loaded more of the feed keeps it.
      old && old.feed.items.length > next.feed.items.length
        ? { ...next, feed: old.feed }
        : next,
    );
  }
  async function failed(e: unknown) {
    if (!alive.current) return;
    if (String(e).includes(canceled)) return;
    // A refused identity check does not end the session.
    if (/^Error: 401(?! (invalid_identity|nonce_missing))/.test(String(e)))
      await exit();
    else if (/^Error: (401|403)/.test(String(e)))
      Alert.alert(
        l("Kimlik doğrulanamadı", "Identity not confirmed"),
        l(
          "Giriş yaptığın hesapla yeniden dene.",
          "Try again with the account you signed in with.",
        ),
      );
    else
      Alert.alert(
        l("İşlem tamamlanamadı", "Request failed"),
        l(
          "Veriler eski olabilir. Yenile ve tekrar dene.",
          "Data may be stale. Refresh and retry.",
        ),
      );
  }
  const shownId = detail?.cveId;
  useEffect(() => {
    let current = true;
    decide([]);
    if (shownId)
      decisions(api, shownId)
        .then((rows) => current && decide(rows))
        .catch((e) => (current ? failed(e) : undefined));
    return () => {
      current = false;
    };
  }, [shownId]);
  useEffect(() => {
    alive.current = true;
    Storage.getItem("vm-light")
      .then((saved) => alive.current && toggle(saved === "1"))
      .catch(() => {});
    permission()
      .then((now) => alive.current && allow(now === "on"))
      .catch(() => {});
    run(async () => {
      api.language = (await api.call<S["Me"]>("me")).language;
      // Not worth an error message: the next start tries again.
      await followTimezone(api).catch(() => {});
      // Whoever has an inventory starts with its vulnerabilities.
      const own = await api.call<S["InventoryPage"]>("inventory?limit=1");
      if (own.items.length) {
        const first = { ...everything, mine: true };
        path.current = feedPath(first);
        look(first);
      }
    });
    // A tapped notification leads to the list of alerts, where the new one is on top.
    const show = () => {
      dismiss();
      open(undefined);
      editing(undefined);
      declare(undefined);
      begin(undefined);
      read(false);
      showOffline(false);
      go(3);
      // The alert is newer than the lists on the screen.
      freshen();
    };
    const fail = () => {
      if (alive.current)
        Alert.alert(
          l("Bildirim bağlantısı kurulamadı", "Notifications unavailable"),
        );
    };
    const stop = observe(api, show, fail, freshen);
    return () => {
      alive.current = false;
      stop();
    };
  }, []);
  const asked = useRef(false);
  const calm = !!data && !waiting && !detail;
  useEffect(() => {
    // Not over a link or a notification that the person has just opened.
    if (!calm || asked.current) return;
    asked.current = true;
    unasked()
      .then((first) => {
        if (!first || !alive.current) return;
        // One button: Apple wants its own question to follow in any case.
        Alert.alert(
          l("Yeni açıklardan haberin olsun", "Hear about new vulnerabilities"),
          l(
            "Ürünlerini etkileyen bir açık çıktığında bildirim gönderebilmemiz için iPhone şimdi iznini isteyecek.",
            "iPhone will now ask for your permission, so that we can notify you when a vulnerability affects your products.",
          ),
          [
            {
              text: l("Devam", "Continue"),
              onPress: () =>
                register(api, true)
                  // Offline the answer still counts. The next start sends it.
                  .catch(() => {})
                  .then(permission)
                  .then((now) => alive.current && allow(now === "on"))
                  .catch(() => {}),
            },
          ],
        );
      })
      .catch(() => {});
  }, [calm]);
  const refresh = b(l("Yenile", "Refresh"), () => run(async () => {}));
  const logout = b(l("Çıkış yap", "Sign out"), () =>
    run(async () => {
      try {
        await unregister(api).catch(() =>
          Alert.alert(l("Cihaz kaydı kaldırılamadı", "Device unlink failed")),
        );
        await api.call("auth/logout", "POST");
      } finally {
        await exit();
      }
    }, false),
  );
  if (offline)
    return (
      <Guest
        mock={false}
        en={api.language === "en"}
        client={() => api}
        login={() => showOffline(false)}
        signedIn
      />
    );
  if (legal && !waiting)
    return (
      <Legal
        en={api.language === "en"}
        light={light}
        back={() => read(false)}
      />
    );
  if (!data)
    return screen(
      <>
        {busy && <Laptop size={170} steps={30} />}
        {t(
          busy
            ? l("Yükleniyor…", "Loading…")
            : l("Bağlantı kurulamadı", "Connection failed"),
        )}
        {refresh}
        {b(l("Genel akışı görüntüle", "View public feed"), () =>
          showOffline(true),
        )}
        {logout}
      </>,
    );
  const { feed, units, prefs, stars, interests, plans } = data;
  const alerts = data.alerts.items;
  const nav = tabs(titles, tab, (i) => {
    open(undefined);
    editing(undefined);
    declare(undefined);
    begin(undefined);
    go(i);
  });
  /** Changes what the feed shows, once the server has answered. */
  const show = (change: Partial<Shown>, close = false) =>
    run(async () => {
      const next = { ...view, q: query, ...change };
      const asked = feedPath(next);
      const page = await api.call<S["CvePage"]>(asked);
      if (!alive.current) return;
      path.current = asked;
      look(next);
      set((old) => old && { ...old, feed: page });
      if (close) expand("");
    }, false);
  const label = (u: S["Inventory"]) =>
    (u.productName ?? u.productId) +
    " · " +
    (u.version ?? l("sürüm girilmedi", "no version"));
  const ownedIds = units.map((u) => u.productId);
  const about = (c: S["Cve"]) => productNames(c, ownedIds);
  const unitName = (id: string) => {
    const u = units.find((unit) => unit.id === id);
    return u ? label(u) : id;
  };
  const update = (p: Partial<S["Preferences"]>) =>
    run(() => api.preferences({ ...prefs, ...p }));
  function follow(
    kind: S["Interest"]["kind"],
    targetId: string,
    label: string,
    active = label,
  ) {
    const sub = interests.find(
      (s) => s.kind === kind && s.targetId === targetId,
    );
    return b(sub ? "✓ " + active : label, () =>
      run(() =>
        sub
          ? api.call("subscriptions/" + enc(sub.id), "DELETE")
          : api.subscribe({ kind, targetId }, randomUUID()),
      ),
    );
  }
  const install = (
    productId: string,
    version: string | null,
    platform: string | null = null,
  ) =>
    api.inventory(
      {
        productId,
        version,
        platform,
        internet: null,
        critical: null,
        muted: false,
      },
      randomUUID(),
    );
  const owned = (productId: string) =>
    units.some((u) => u.productId === productId);
  const add = (product: NonNullable<typeof adding>) =>
    b(
      owned(product.id)
        ? l("Başka kurulum ekle", "Add another installation")
        : l("Kullanıyorum", "I use this"),
      () => begin(product),
      false,
      undefined,
      [product.name, product.vendor].filter(Boolean).join(" · "),
    );
  if (waiting)
    return (
      <LinkScreen
        key={waiting.id}
        {...{ waiting, light, busy }}
        source={api}
        en={api.language === "en"}
        account={{
          api,
          save: (p, version, platform) =>
            run(async () => {
              await install(p.id, version, platform);
              // The new entry is what the person sees next.
              dismiss();
              open(undefined);
              editing(undefined);
              declare(undefined);
              begin(undefined);
              go(1);
            }),
          follow: (p) =>
            follow(
              "product",
              p.id,
              l("Takip et", "Follow"),
              l("Takip ediliyor", "Following"),
            ),
        }}
      />
    );
  const vendorOf = (p: S["Product"]) =>
    p.vendorName &&
    (/^(n\/a|unknown|unspecified)$/i.test(p.vendorName)
      ? l("Üretici belirtilmemiş", "Vendor not stated")
      : p.vendorName);
  const names = catalog.map((p) => p.name.toLowerCase());
  const affectedHelp = l(
    "Etkileniyorum: Sürümünü ve kaç ortamda kullandığını sorar, bu açığı planına ekler.",
    "I'm affected: Asks for your version and number of environments, then adds this vulnerability to your plan.",
  );
  const declareAffected = (
    title: string,
    product: { id: string; name: string },
    unit?: S["Inventory"],
  ) => b(title, () => declare({ product, unit }), true);
  const planOf = (f: S["Finding"]) =>
    plans.find(
      (p) =>
        p.status === "open" &&
        p.inventoryId === f.inventoryId &&
        p.cveId === f.cveId,
    );
  const showPlan = () => {
    open(undefined);
    declare(undefined);
    go(2);
  };
  const useHelp = l(
    "Kullanıyorum: Sürümünü sorar ve ürünü envanterine ekler. Seni etkileyen yeni açıklarda uyarı alırsın.",
    "I use this: Asks for your version and adds the product to your inventory. You get alerts for new vulnerabilities that affect you.",
  );
  const inInventory = l("✓ Envanterinde", "✓ In your inventory");
  /** A snooze that has ended counts as open again. */
  const current = (f: S["Finding"]) =>
    f.status === "deferred" && f.until && new Date(f.until) <= new Date()
      ? "open"
      : f.status;
  // The API has no status of its own for "not affected": it is resolved with this reason.
  const notAffected = "not_affected";
  const reopen = [l("Yeniden aç", "Reopen"), "open", ""];
  const settle = [
    [l("Etkilenmiyorum", "Not affected"), "resolved", notAffected],
    [l("Giderdim", "Resolved"), "resolved", ""],
  ];
  const answers = {
    open: settle,
    deferred: [reopen, ...settle],
    resolved: [reopen],
  };
  const sort = sortOf(view);
  const list = feed.items;
  // Outside the card, so that a heading does not read like the vulnerability's name.
  const heading = (c: S["Cve"], before?: S["Cve"]) => {
    const rank = liveRank(c);
    if (sort !== "personal" || rank === 2) return null;
    if (before && liveRank(before) === rank) return null;
    return rank === 0 ? (
      t(l("Seni etkileyenler", "Affecting you"), 19)
    ) : (
      <>
        {t(l("Etkiliyor mu, belli değil", "Not clear if you are affected"), 19)}
        {t(
          l(
            "Bu ürünleri kullanıyorsun, ama ya sürümünü yazmadın ya da kaynak etkilenen sürümleri açıkça vermiyor. Envanter'de sürümünü yazarsan çoğu netleşir.",
            "You use these products, but either your version is missing or the source is unclear about affected versions. Entering your version in Inventory settles most of them.",
          ),
          14,
        )}
      </>
    );
  };
  const modes = ["important", "urgent", "digest", "off", "all"] as const;
  const labels = [
    l("Acil ve yüksek", "Urgent and high"),
    l("Yalnız acil", "Urgent only"),
    l("Günlük özet", "Daily digest"),
    l("Kapalı", "Off"),
    l("Tüm eşleşmeler", "All matches"),
  ];
  const hour = (value: string | null) =>
    String(((Number(value?.slice(0, 2)) || 0) + 1) % 24).padStart(2, "0") +
    ":00";
  return screen(
    <View pointerEvents={busy ? "none" : "auto"} style={{ gap: 14 }}>
      {t(busy ? "…" : titles[tab], 28)}
      <Scan on={busy} />
      {detail && affected ? (
        <PlanForm
          {...{ light, api, run, ...affected }}
          en={api.language === "en"}
          cveId={detail.cveId}
          close={() => declare(undefined)}
          saved={showPlan}
        />
      ) : adding ? (
        <AddForm
          {...{ light, api }}
          en={api.language === "en"}
          product={adding}
          close={() => begin(undefined)}
          save={(version) =>
            run(async () => {
              await install(adding.id, version);
              begin(undefined);
              // The new entry is in the inventory below, no longer under the results.
              results([]);
              seek("");
            })
          }
        />
      ) : detail ? (
        <>
          {b("‹ " + titles[tab], () => open(undefined))}
          {!!about(detail) && t(about(detail), 18)}
          {t(detail.cveId, 16, mint)}
          {t(detail.title, 24)}
          {t(
            l("Yayımlandı: ", "Published: ") +
              when(detail.publishedAt) +
              "\n" +
              l("Güncellendi: ", "Updated: ") +
              when(detail.modifiedAt),
            14,
          )}
          {t(detail.summary)}
          {t(
            "CVSS " +
              (detail.cvss[0]?.score ?? "—") +
              " · EPSS " +
              (detail.epss ?? "—") +
              " · KEV " +
              (detail.kev === null
                ? "—"
                : detail.kev
                  ? l("Evet", "Yes")
                  : l("Hayır", "No")),
          )}
          <Severity score={detail.cvss[0]?.score} light={light} />
          {detail.matches.map((m) =>
            card(
              <>
                {t(
                  unitName(m.inventoryId) +
                    " · " +
                    impact[m.impact] +
                    " · " +
                    priority[m.priority],
                )}
                {t([...m.reasons, ...m.missing].join(" · "))}
              </>,
              m.inventoryId,
            ),
          )}
          {findings
            .filter((f) => f.cveId === detail.cveId)
            .map((f) =>
              card(
                <>
                  {t(
                    unitName(f.inventoryId) +
                      " · " +
                      (current(f) === "resolved" && f.reason === notAffected
                        ? l("Etkilenmiyorum", "Not affected")
                        : findingStatus[current(f)]) +
                      (current(f) === "deferred" && f.until
                        ? " · " + when(f.until)
                        : ""),
                  )}
                  {planOf(f) ? (
                    <>
                      {t(
                        l(
                          `Planında · ${planOf(f)!.fixed} / ${planOf(f)!.environments} ortamda giderildi`,
                          `On your plan · fixed in ${planOf(f)!.fixed} of ${planOf(f)!.environments} environments`,
                        ),
                      )}
                      {b(l("Plana git", "Go to plan"), showPlan, true)}
                    </>
                  ) : (
                    <>
                      {current(f) !== "resolved" &&
                        t(
                          l(
                            "Planladım: Sürümünü ve ortam sayısını sorar, ilerlemeni Plan sekmesinde gösterir.",
                            "Planned: Asks for your version and number of environments, then shows your progress in the Plan tab.",
                          ),
                          14,
                        )}
                      {answers[current(f)].map(([label, status, reason]) => (
                        <View key={label}>
                          {b(label, () =>
                            run(() =>
                              api.call("findings/" + enc(f.id), "PATCH", {
                                status,
                                until: null,
                                reason,
                                revision: f.revision,
                              }),
                            ),
                          )}
                        </View>
                      ))}
                      {current(f) !== "resolved" &&
                        units
                          .filter((u) => u.id === f.inventoryId)
                          .map((u) => (
                            <View key={u.id}>
                              {declareAffected(
                                l("Planladım", "Planned"),
                                {
                                  id: u.productId,
                                  name: u.productName ?? u.productId,
                                },
                                u,
                              )}
                            </View>
                          ))}
                    </>
                  )}
                </>,
                f.id,
              ),
            )}
          {[...new Set(detail.products.map((p) => p.productId))].map((id) => {
            const ranges = detail.products.filter((p) => p.productId === id);
            return card(
              <>
                {t(ranges[0].productName ?? id)}
                {t(
                  [
                    ...new Set(
                      ranges
                        .map((r) => versionRange(r, api.language === "en"))
                        .filter(Boolean),
                    ),
                  ].join("\n"),
                  14,
                )}
                {owned(id) ? (
                  <Pop>{t(inInventory, 14, mint)}</Pop>
                ) : (
                  <>
                    {t(affectedHelp, 14)}
                    {declareAffected(l("Etkileniyorum", "I'm affected"), {
                      id,
                      name: ranges[0].productName ?? id,
                    })}
                    {t(useHelp, 14)}
                    {add({ id, name: ranges[0].productName ?? id })}
                    {t(
                      l(
                        "Sadece takip et: Kullanmadığın ürünün açıklarını Akış > Filtreler > Takip ettiklerim altında toplar. Bildirim göndermez.",
                        "Follow only: Collects this product's vulnerabilities under Feed > Filters > Following, without using it. Sends no alerts.",
                      ),
                      14,
                    )}
                    {follow(
                      "product",
                      id,
                      l("Sadece takip et", "Follow only"),
                      l("Takip ediliyor", "Following"),
                    )}
                  </>
                )}
              </>,
              id,
            );
          })}
          {t(fixLabels(api.language === "en")[detail.remediation.status], 20)}
          {detail.sources.some((s) => !s.available) &&
            t(
              l(
                "Kaynağa ulaşılamadı. Bilgiler eski olabilir.",
                "Source unavailable. Data may be stale.",
              ),
            )}
          {t(
            [
              ...detail.remediation.fixedVersions,
              ...detail.remediation.steps,
              ...detail.remediation.workarounds,
              ...detail.remediation.verification,
            ].join("\n"),
          )}
          {detail.sources.map((s) => (
            <View key={s.id}>
              {t(s.title + " · " + when(s.checkedAt))}
              {s.url?.startsWith("https://") &&
                b(l("Kaynağı aç", "Open source"), () =>
                  Linking.openURL(s.url!),
                )}
            </View>
          ))}
          {follow(
            "solution",
            detail.cveId,
            l("Çözüm bildirimleri", "Solution alerts"),
          )}
          {b(
            stars.some((s) => s.cveId === detail.cveId)
              ? l("Kaydı kaldır", "Remove bookmark")
              : l("Kaydet", "Bookmark"),
            () =>
              run(() =>
                api.call(
                  "bookmarks/" + enc(detail.cveId),
                  stars.some((s) => s.cveId === detail.cveId)
                    ? "DELETE"
                    : "PUT",
                ),
              ),
          )}
        </>
      ) : edit ? (
        <>
          {t(edit.productName ?? edit.productId)}
          <VersionPicker
            {...{ light, api }}
            en={api.language === "en"}
            productId={edit.productId}
            label={l("Sürüm", "Version")}
            value={edit.version ?? ""}
            change={(v) => editing({ ...edit, version: v || null })}
          />
          {field(l("Platform", "Platform"), edit.platform ?? "", (v) =>
            editing({ ...edit, platform: v || null }),
          )}
          {field(
            l("Ortam sayısı", "Number of environments"),
            String(edit.environments ?? ""),
            (v) =>
              (!v || parseCount(v)) &&
              editing({ ...edit, environments: parseCount(v) }),
          )}
          {(["internet", "critical", "muted"] as const).map((k) => (
            <View key={k}>
              {b(
                {
                  internet: l("İnternete açık", "Internet facing"),
                  critical: l("İş için kritik", "Business critical"),
                  muted: l("Sessize al", "Mute"),
                }[k] +
                  " · " +
                  (edit[k] === null
                    ? l("Bilmiyorum", "Unknown")
                    : edit[k]
                      ? l("Evet", "Yes")
                      : l("Hayır", "No")),
                () =>
                  editing({
                    ...edit,
                    [k]:
                      k === "muted"
                        ? !edit[k]
                        : edit[k] === null
                          ? true
                          : edit[k]
                            ? false
                            : null,
                  }),
              )}
            </View>
          ))}
          {b(l("Kaydet", "Save"), () =>
            run(async () => {
              const { id, ...body } = edit;
              await api.call("inventory/" + enc(id), "PATCH", body);
              editing(undefined);
            }),
          )}
          {b(l("Vazgeç", "Cancel"), () => editing(undefined))}
        </>
      ) : tab === 0 ? (
        <>
          {segments(
            [
              l("Tüm açıklar", "All vulnerabilities"),
              l("Benim ürünlerim", "My products"),
            ],
            +view.mine,
            (i) => view.mine !== !!i && show({ mine: !!i }),
          )}
          {t(when(feed.asOf), 14, mint)}
          {field(l("CVE veya ürün", "CVE or product"), query, search)}
          {b(l("Ara", "Search"), () => show({}, true))}
          <View style={{ display: "flex", flexDirection: "row", gap: 10 }}>
            <View style={{ flex: 1 }}>
              {b(l("Sırala", "Sort"), () =>
                expand(panel === "sort" ? "" : "sort"),
              )}
            </View>
            <View style={{ flex: 1 }}>
              {b(l("Filtreler", "Filters") + " · " + filterCount(view), () =>
                expand(panel === "filter" ? "" : "filter"),
              )}
            </View>
          </View>
          {t(l("Sıralama: ", "Order: ") + sortLabels[sort], 13)}
          {panel === "sort" &&
            card(
              sorts
                .filter((key) => view.mine || key !== "personal")
                .map((key) => (
                  <View key={key}>
                    {b(
                      sortLabels[key],
                      () =>
                        show(
                          { sort: key === usualSort(view.mine) ? null : key },
                          true,
                        ),
                      key === sort,
                      key === sort,
                    )}
                  </View>
                )),
            )}
          {panel === "filter" &&
            card(
              <>
                {t(l("İstismar durumu", "Exploitation"), 18)}
                {exploitation.map(([value, label]) => (
                  <View key={label}>
                    {b(
                      label,
                      () => show({ exploited: value }),
                      view.exploited === value,
                      view.exploited === value,
                    )}
                  </View>
                ))}
                {t(
                  l(
                    "Saldırılarda kullanıldığı CISA KEV listesinde ya da üretici tarafından doğrulanan açıklar. “Bilinen istismar yok”, istismar edilemez demek değildir.",
                    "Based on attacks confirmed by the CISA KEV list or the vendor. “No known exploitation” does not mean that it cannot be exploited.",
                  ),
                  14,
                )}
                {t(l("Diğer filtreler", "Other filters"), 18)}
                {choices.map(([key, label]) => (
                  <View key={key}>
                    {b(
                      label,
                      () =>
                        show({
                          picks: view.picks.includes(key)
                            ? view.picks.filter((k) => k !== key)
                            : [...view.picks, key],
                        }),
                      view.picks.includes(key),
                      view.picks.includes(key),
                    )}
                  </View>
                ))}
                {field(l("Üretici kimliği", "Vendor ID"), vendor, setVendor)}
                {field(l("Ürün kimliği", "Product ID"), product, setProduct)}
                {field(
                  l("Başlangıç · YYYY-MM-DD", "Since · YYYY-MM-DD"),
                  since,
                  setSince,
                )}
                {b(l("Uygula", "Apply"), () =>
                  show({ vendor, product, since }, true),
                )}
                {b(l("Temizle", "Clear"), () => {
                  search("");
                  setVendor("");
                  setProduct("");
                  setSince("");
                  show(
                    { ...everything, mine: view.mine, sort: view.sort },
                    true,
                  );
                })}
              </>,
            )}
          {!list.length &&
            (view.mine && !units.length ? (
              <>
                <Laptop size={190} />
                {t(
                  l(
                    "Envanterin boş. Kullandığın ürünleri ekleyince açıkları burada toplanır.",
                    "Your inventory is empty. Add the products you use to collect their vulnerabilities here.",
                  ),
                )}
                {b(
                  l("Envantere git", "Go to inventory"),
                  () => {
                    go(1);
                  },
                  true,
                )}
              </>
            ) : (
              t(l("Eşleşen kayıt yok.", "No matching records."))
            ))}
          {list.map((c, i) => (
            <React.Fragment key={c.cveId}>
              {heading(c, list[i - 1])}
              <CveCard
                cve={c}
                light={light}
                en={api.language === "en"}
                owned={ownedIds}
                updated={sort === "modified"}
                open={() => open(c)}
              />
            </React.Fragment>
          ))}
          {feed.nextCursor &&
            b(l("Daha fazla", "Load more"), () =>
              run(async () => {
                const page = await api.call<S["CvePage"]>(
                  path.current + "&cursor=" + enc(feed.nextCursor!),
                );
                set({
                  ...data,
                  feed: { ...page, items: [...feed.items, ...page.items] },
                });
              }, false),
            )}
        </>
      ) : tab === 1 ? (
        <>
          {field(l("Ürün", "Product"), wanted, seek)}
          {b(l("Katalogda ara", "Search catalog"), () =>
            run(
              async () =>
                results(
                  (
                    await api.call<S["ProductPage"]>(
                      "products?q=" + enc(wanted),
                    )
                  ).items,
                ),
              false,
            ),
          )}
          {!!catalog.length && t(useHelp, 14)}
          {!!catalog.length &&
            t(
              l(
                "Üreticiyi takip et: Bu firmanın tüm ürünlerindeki açıkları Akış > Filtreler > Takip ettiklerim altında toplar. Bildirim göndermez.",
                "Follow vendor: Collects vulnerabilities in all of this company's products under Feed > Filters > Following. Sends no alerts.",
              ),
              14,
            )}
          {new Set(names).size < names.length &&
            t(
              l(
                "Aynı adda birden çok ürün var. Üretici adına bak: En çok açık kaydı olan genelde aradığındır.",
                "Several products share a name. Check the vendor: the one with the most records is usually the right one.",
              ),
              14,
            )}
          {catalog.map((p) =>
            card(
              <>
                {t(p.name, 18)}
                {!!p.vendorName &&
                  t(
                    vendorOf(p) +
                      (p.cveCount === undefined
                        ? ""
                        : l(
                            ` · ${p.cveCount} açık kaydı`,
                            ` · ${p.cveCount} records`,
                          )),
                    14,
                  )}
                {owned(p.id) && <Pop>{t(inInventory, 14, mint)}</Pop>}
                {add({ id: p.id, name: p.name, vendor: vendorOf(p) })}
                {follow(
                  "vendor",
                  p.vendorId,
                  l("Üreticiyi takip et", "Follow vendor"),
                  l("Üretici takip ediliyor", "Following vendor"),
                )}
              </>,
              p.id,
            ),
          )}
          {!units.length && !catalog.length && (
            <>
              <Laptop size={190} />
              {t(
                l(
                  "Envanterin boş. Kullandığın ürünü yukarıdan ara.",
                  "Your inventory is empty. Search above for a product you use.",
                ),
              )}
            </>
          )}
          {units.map((u) =>
            card(
              <>
                {t(label(u))}
                {!!u.environments &&
                  t(
                    l(
                      `${u.environments} ortamda kullanılıyor`,
                      `Used in ${u.environments} environments`,
                    ),
                    14,
                  )}
                {b(
                  u.version
                    ? l("Düzenle", "Edit")
                    : l("Sürümünü gir", "Enter your version"),
                  () => editing(u),
                  !u.version,
                  undefined,
                  label(u),
                )}
                {b(l("Kaldır", "Remove"), () =>
                  Alert.alert(
                    l("Kurulum kaldırılsın mı?", "Remove installation?"),
                    label(u),
                    [
                      { text: l("Vazgeç", "Cancel") },
                      {
                        text: l("Kaldır", "Remove"),
                        style: "destructive",
                        onPress: () =>
                          run(() =>
                            api.call("inventory/" + enc(u.id), "DELETE"),
                          ),
                      },
                    ],
                  ),
                )}
              </>,
              u.id,
            ),
          )}
        </>
      ) : tab === 2 ? (
        <Plans
          {...{ light, api, run, plans, priority }}
          en={api.language === "en"}
          cheer={() => cheer((n) => n + 1)}
          open={(cveId) =>
            run(async () =>
              open(await api.call<S["Cve"]>("cves/" + enc(cveId))),
            )
          }
        />
      ) : tab === 3 ? (
        <>
          {!alerts.length && (
            <>
              <Laptop size={190} happy />
              {t(l("Uyarı yok", "No alerts"))}
            </>
          )}
          {alerts.map((a) =>
            card(
              <>
                <View
                  style={{
                    display: "flex",
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                  }}
                >
                  {t((a.read ? "✓ " : "● ") + a.cveId)}
                  {!a.read && <Lurker />}
                </View>
                {t(a.reason)}
                {b(l("Aç", "Open"), () =>
                  run(async () => {
                    await api.call("alerts/" + enc(a.id), "PATCH", {
                      read: true,
                      snoozeUntil: null,
                      revision: a.revision,
                    });
                    open(await api.call<S["Cve"]>("cves/" + enc(a.cveId)));
                  }),
                )}
                {b(l("1 saat ertele", "Snooze 1h"), () =>
                  run(() =>
                    api.call("alerts/" + enc(a.id), "PATCH", {
                      read: false,
                      snoozeUntil: new Date(Date.now() + 3600000).toISOString(),
                      revision: a.revision,
                    }),
                  ),
                )}
              </>,
              a.id,
            ),
          )}
          {data.alerts.nextCursor &&
            b(l("Daha fazla", "Load more"), () =>
              run(async () => {
                const page = await api.call<S["AlertPage"]>(
                  "alerts?limit=100&cursor=" + enc(data.alerts.nextCursor!),
                );
                set({
                  ...data,
                  alerts: { ...page, items: [...alerts, ...page.items] },
                });
              }, false),
            )}
        </>
      ) : (
        <>
          {b("Türkçe / English", () =>
            run(async () => {
              const me = await api.call<S["Me"]>("me");
              api.language = (
                await api.call<S["Me"]>("me", "PATCH", {
                  revision: me.revision,
                  language: me.language === "tr" ? "en" : "tr",
                })
              ).language;
            }),
          )}
          {b(
            l("Görünüm", "Appearance") +
              " · " +
              (light ? l("Açık", "Light") : l("Koyu", "Dark")),
            () => {
              toggle(!light);
              Storage.setItem("vm-light", light ? "0" : "1").catch(() => {});
            },
          )}
          {b(
            notify
              ? l("✓ Bildirimler açık", "✓ Notifications are on")
              : l("Bildirimleri aç", "Enable notifications"),
            () =>
              run(async () => {
                // iOS asks only once; after a refusal the switch is in Settings.
                const before = await permission();
                const on = await register(api, true);
                allow(on);
                if (on ? before === "on" : before === "settings")
                  await Linking.openSettings();
              }, false),
          )}
          {t(l("Bildirim sesi", "Notification sound"), 20)}
          {t(
            notify
              ? l(
                  "Dokununca örnek bir bildirimle çalar.",
                  "Tap one to hear it with a sample notification.",
                )
              : l(
                  "Duymak için önce bildirimleri aç.",
                  "Enable notifications to hear them.",
                ),
          )}
          {sounds.map(([id, tr, en]) => {
            const on = (prefs.sound ?? "ghost") === id;
            return (
              <React.Fragment key={id}>
                {b(
                  (on ? "✓ " : "○ ") + l(tr, en),
                  () => {
                    if (notify) hear(id, l(tr, en)).catch(() => {});
                    if (!on) update({ sound: id });
                  },
                  on,
                )}
              </React.Fragment>
            );
          })}
          <AlertSettings
            light={light}
            en={api.language === "en"}
            value={prefs.generalMinCvss}
            verify={prefs.verifyCritical}
            exploited={prefs.activeExploitation}
            save={update}
          />
          {t(
            l(
              "Bildirim modu · Kapalı tüm anlık uyarıları durdurur",
              "Delivery mode · Off stops all push alerts",
            ),
          )}
          {b(labels[modes.indexOf(prefs.mode)], () =>
            update({
              mode: modes[(modes.indexOf(prefs.mode) + 1) % modes.length],
            }),
          )}
          {b(
            (prefs.solutions ? "✓ " : "○ ") +
              l("Takip ettiğim çözümler", "Tracked solutions"),
            () => update({ solutions: !prefs.solutions }),
          )}
          {t(l("Sessiz saatler", "Quiet hours") + " · " + prefs.timezone)}
          {b(
            l("Başlangıç", "Start") +
              " · " +
              (prefs.quietStart ?? l("Kapalı", "Off")),
            () =>
              update({
                quietStart: hour(prefs.quietStart),
                quietEnd: prefs.quietEnd ?? "07:00",
              }),
          )}
          {b(
            l("Bitiş", "End") + " · " + (prefs.quietEnd ?? l("Kapalı", "Off")),
            () =>
              update({
                quietEnd: hour(prefs.quietEnd),
                quietStart: prefs.quietStart ?? "22:00",
              }),
          )}
          {b(
            (prefs.bypass ? "✓ " : "○ ") +
              l("Acil uyarılara izin ver", "Allow urgent"),
            () => update({ bypass: !prefs.bypass }),
          )}
          {logout}
          {b(l("Gizlilik ve kullanım koşulları", "Privacy and terms"), () =>
            read(true),
          )}
          {b(l("Hesabımı sil", "Delete my account"), () =>
            Alert.alert(
              l(
                "Hesap ve envanter kalıcı olarak silinsin mi?",
                "Permanently delete your account and inventory?",
              ),
              l(
                "Silmeden önce kimliğini bir kez daha onaylaman istenecek. O ekranda devam etmek hesabını siler, yeni bir giriş açmaz.",
                "You will be asked to confirm your identity once more. Continuing there deletes your account. It is not a new sign-in.",
              ),
              [
                { text: l("Vazgeç", "Cancel"), style: "cancel" },
                {
                  text: l("Kalıcı olarak sil", "Delete permanently"),
                  style: "destructive",
                  onPress: () =>
                    run(async () => {
                      const me = await api.call<S["Me"]>("me");
                      try {
                        await api.deleteAccount((nonce) =>
                          identity(me.provider, nonce),
                        );
                      } catch (e) {
                        if (!String(e).includes(canceled)) throw e;
                        return Alert.alert(
                          l(
                            "Hesabın silinmedi",
                            "Your account was not deleted",
                          ),
                          l(
                            "Kimlik onayı tamamlanmadı. Hesabın ve envanterin duruyor.",
                            "The identity check was not completed. Your account and inventory are still there.",
                          ),
                        );
                      }
                      await exit();
                      Alert.alert(
                        l("Hesabın silindi", "Your account is deleted"),
                        l(
                          "Envanterin ve hesabına bağlı bütün kayıtlar silindi. Yeniden giriş yaparsan boş, yeni bir hesap açılır.",
                          "Your inventory and everything linked to your account are deleted. Signing in again opens a new, empty account.",
                        ),
                      );
                    }, false),
                },
              ],
            ),
          )}
        </>
      )}
      {refresh}
    </View>,
    <>
      {nav}
      {finished > 0 && <Party key={finished} />}
    </>,
    (affected && "affected") ??
      (adding && "adding") ??
      detail?.cveId ??
      edit?.id ??
      String(tab),
    affected || adding ? 30 : detail || edit ? 20 : tab,
  );
}
/** Quiet hours and the daily digest follow the device, also after travelling. */
async function followTimezone(api: Api) {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const prefs = await api.preferences();
  if (timezone && timezone !== prefs.timezone)
    await api.preferences({ ...prefs, timezone });
}
/** Installations already handled no longer pull a record to the top. */
function liveRank(c: S["Cve"]) {
  if (c.status === "withdrawn") return 2;
  const open = c.matches.filter((m) => (m.status ?? "open") === "open");
  return open.some((m) => m.impact === "affected")
    ? 0
    : open.some((m) => m.impact === "possible")
      ? 1
      : 2;
}
