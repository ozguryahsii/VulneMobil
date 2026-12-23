import Guest from "./Guest";
import AlertSettings from "./AlertSettings";
import Plans, { PlanForm } from "./Plans";
import { parseCount, productNames } from "./planning";
import React, { useEffect, useRef, useState } from "react";
import { Alert, View, Linking } from "react-native";
import { randomUUID } from "expo-crypto";
import { Api, type Proof } from "./api";
import { observe, permission, register, unregister } from "./push";
import { canceled } from "./trial";
import Storage from "@react-native-async-storage/async-storage";
import type { components } from "./generated";
import Legal from "./Legal";
import { Laptop, Lurker, Party, Pop, Scan, Severity } from "./scenes";
import { localTime, theme } from "./ui";
type S = components["schemas"];
const enc = encodeURIComponent;
async function snapshot(api: Api, q: string) {
  const [feed, units, prefs, alerts, stars, interests, findings, plans] =
    await Promise.all([
      api.call<S["CvePage"]>("cves?sort=personal" + q),
      api.pages<S["Inventory"]>("inventory"),
      api.preferences(),
      api.pages<S["Alert"]>("alerts"),
      api.pages<S["Bookmark"]>("bookmarks"),
      api.pages<S["Interest"]>("subscriptions"),
      api.pages<S["Finding"]>("findings"),
      api.pages<S["Plan"]>("plans"),
    ]);
  return { feed, units, prefs, alerts, stars, interests, findings, plans };
}
export default function Live({
  identity,
  api,
  exit,
}: {
  identity: (provider: "apple" | "google", nonce: string) => Promise<Proof>;
  api: Api;
  exit: () => Promise<void>;
}) {
  const [offline, showOffline] = useState(false);
  const [data, set] = useState<Awaited<ReturnType<typeof snapshot>>>();
  const [tab, go] = useState(0),
    [detail, open] = useState<S["Cve"]>(),
    [query, search] = useState(""),
    [catalog, results] = useState<S["Product"][]>([]),
    [edit, editing] = useState<S["Inventory"]>(),
    [affected, declare] = useState<{
      product: { id: string; name: string };
      unit?: S["Inventory"];
    }>(),
    [light, toggle] = useState(false),
    [notify, allow] = useState(false),
    [busy, wait] = useState(false),
    [legal, read] = useState(false);
  const [filters, select] = useState<string[]>([]);
  const [panel, expand] = useState(false);
  const [finished, cheer] = useState(0);
  const [vendor, setVendor] = useState("");
  const [product, setProduct] = useState("");
  const [since, setSince] = useState("");
  const lock = useRef(false),
    alive = useRef(true),
    filter = useRef("");
  const { screen, text: t, button: b, field, card, tabs, mint } = theme(light);
  const l = (tr: string, en: string) => (api.language === "en" ? en : tr);
  const when = (at: string) => localTime(at, api.language === "en");
  const choices = [
    ["scope=following", l("Takip ettiklerim", "Following")],
    ["kev=true", l("Aktif istismar", "Known exploitation")],
    ["fixStatus=fixed", l("Yama var", "Patched")],
    ["bookmarked=true", l("Kaydettiklerim", "Bookmarks")],
    ["severity=critical", l("Kritik", "Critical")],
  ];
  const fixLabels = {
    fixed: l("Yama var", "Patch available"),
    workaround_only: l("Geçici önlem", "Workaround"),
    not_available: l(
      "Henüz doğrulanmış bir çözüm yok.",
      "No verified fix yet.",
    ),
    conflicting: l("Kaynaklar çelişiyor", "Conflicting sources"),
    unverified: l("Doğrulanmadı", "Unverified"),
    wont_fix: l("Yama planlanmıyor", "No patch planned"),
    withdrawn: l("Geri çekildi", "Withdrawn"),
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
    wait(true);
    try {
      await work();
      if (refresh && alive.current) {
        const next = await snapshot(api, filter.current);
        if (alive.current) set(next);
        if (detail && alive.current)
          open(await api.call<S["Cve"]>("cves/" + enc(detail.cveId)));
      }
    } catch (e) {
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
    } finally {
      lock.current = false;
      if (alive.current) wait(false);
    }
  }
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
    });
    const show = (cve: S["Cve"]) => {
      declare(undefined);
      open(cve);
    };
    const stop = observe(api, show, () => {
      if (alive.current)
        Alert.alert(
          l("Bildirim bağlantısı kurulamadı", "Notifications unavailable"),
        );
    });
    return () => {
      alive.current = false;
      stop();
    };
  }, []);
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
  if (legal)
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
  const { feed, units, prefs, alerts, stars, interests, findings, plans } =
    data;
  const nav = tabs(titles, tab, (i) => {
    open(undefined);
    editing(undefined);
    declare(undefined);
    go(i);
    search("");
  });
  function versions(r: S["Range"]) {
    const from = r.fromInclusive,
      last = r.untilInclusive,
      next = r.untilExclusive;
    const range =
      from && from === last
        ? from
        : last
          ? l(
              `${from && from + " – "}${last} (dahil)`,
              `${from && from + " – "}${last} (inclusive)`,
            )
          : next
            ? l(
                `${from && from + " – "}${next} öncesi`,
                `${from ? from + " up to, not including, " : "before "}${next}`,
              )
            : from
              ? l(`${from} ve sonrası`, `${from} and later`)
              : "";
    return [range, r.platform].filter(Boolean).join(" · ");
  }
  const label = (u: S["Inventory"]) =>
    (u.productName ?? u.productId) +
    " · " +
    (u.version ?? l("sürüm girilmedi", "no version"));
  const about = (c: S["Cve"]) =>
    productNames(
      c,
      units.map((u) => u.productId),
    );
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
  const owned = (productId: string) =>
    units.some((u) => u.productId === productId);
  function add(productId: string) {
    const title = owned(productId)
      ? l("Başka kurulum ekle", "Add another installation")
      : l("Kullanıyorum", "I use this");
    return b(title, () =>
      run(() =>
        api.inventory(
          {
            productId,
            version: null,
            platform: null,
            internet: null,
            critical: null,
            muted: false,
          },
          randomUUID(),
        ),
      ),
    );
  }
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
    "Kullanıyorum: Ürün envanterine eklenir. Seni etkileyen yeni açıklarda uyarı alırsın.",
    "I use this: Adds the product to your inventory. You get alerts for new vulnerabilities that affect you.",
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
  const list = [...feed.items].sort((a, b) => liveRank(a) - liveRank(b));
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
      ) : detail ? (
        <>
          {b("‹ " + titles[tab], () => open(undefined))}
          {!!about(detail) && t(about(detail), 18)}
          {t(detail.cveId, 16, mint)}
          {t(detail.title, 24)}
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
                  [...new Set(ranges.map(versions).filter(Boolean))].join("\n"),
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
                    {add(id)}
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
          {t(fixLabels[detail.remediation.status], 20)}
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
          {field(l("Sürüm", "Version"), edit.version ?? "", (v) =>
            editing({ ...edit, version: v || null }),
          )}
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
          {t(when(feed.asOf), 14, mint)}
          {field(l("CVE veya ürün", "CVE or product"), query, search)}
          {b(l("Ara", "Search"), () =>
            run(async () => {
              const date = since.trim()
                ? new Date(since.trim()).toISOString()
                : "";
              filter.current =
                "&q=" +
                enc(query) +
                filters.map((f) => "&" + f).join("") +
                (vendor ? "&vendorId=" + enc(vendor) : "") +
                (product ? "&productId=" + enc(product) : "") +
                (date ? "&since=" + enc(date) : "");
              expand(false);
            }),
          )}
          {b(
            l("Filtreler", "Filters") +
              " · " +
              (filters.length +
                Number(!!vendor) +
                Number(!!product) +
                Number(!!since)),
            () => expand(!panel),
          )}
          {panel &&
            card(
              <>
                {choices.map(([key, label]) => (
                  <View key={key}>
                    {b(
                      label,
                      () =>
                        select(
                          filters.includes(key)
                            ? filters.filter((k) => k !== key)
                            : [...filters, key],
                        ),
                      filters.includes(key),
                      filters.includes(key),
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
                {b(l("Temizle", "Clear"), () =>
                  run(async () => {
                    search("");
                    select([]);
                    setVendor("");
                    setProduct("");
                    setSince("");
                    filter.current = "";
                    expand(false);
                  }),
                )}
              </>,
            )}
          {!list.length && t(l("Eşleşen kayıt yok.", "No matching records."))}
          {list.map((c, i) =>
            card(
              <>
                {(!i || liveRank(c) !== liveRank(list[i - 1])) &&
                  t(
                    [
                      l("Seni etkileyenler", "Affecting you"),
                      l("Doğrulama gerekiyor", "Check applicability"),
                      l("Genel akış", "General feed"),
                    ][liveRank(c)],
                    19,
                  )}
                {!!about(c) && t(about(c), 18)}
                {t(c.cveId, 14, mint)}
                {t(c.title, 20)}
                {t(c.summary)}
                {t(
                  "CVSS " +
                    (c.cvss[0]?.score ?? "—") +
                    " · " +
                    fixLabels[c.remediation.status],
                )}
                <Severity score={c.cvss[0]?.score} light={light} />
                {t(when(c.modifiedAt), 13)}
                {b(
                  l("Ayrıntılar", "Details"),
                  () => open(c),
                  false,
                  undefined,
                  c.cveId,
                )}
              </>,
              c.cveId,
            ),
          )}
          {feed.nextCursor &&
            b(l("Daha fazla", "Load more"), () =>
              run(async () => {
                const page = await api.call<S["CvePage"]>(
                  "cves?sort=personal" +
                    filter.current +
                    "&cursor=" +
                    enc(feed.nextCursor!),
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
          {field(l("Ürün", "Product"), query, search)}
          {b(l("Katalogda ara", "Search catalog"), () =>
            run(
              async () =>
                results(
                  (await api.call<S["ProductPage"]>("products?q=" + enc(query)))
                    .items,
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
          {catalog.map((p) =>
            card(
              <>
                {t(p.name)}
                {owned(p.id) && <Pop>{t(inInventory, 14, mint)}</Pop>}
                {add(p.id)}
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
                  l("Düzenle", "Edit"),
                  () => editing(u),
                  false,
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
                "Kimliğini yeniden doğrulaman gerekecek.",
                "You will need to verify your identity again.",
              ),
              [
                { text: l("Vazgeç", "Cancel"), style: "cancel" },
                {
                  text: l("Kalıcı olarak sil", "Delete permanently"),
                  style: "destructive",
                  onPress: () =>
                    run(async () => {
                      const me = await api.call<S["Me"]>("me");
                      await api.deleteAccount((nonce) =>
                        identity(me.provider, nonce),
                      );
                      await exit();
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
    (affected && "affected") ?? detail?.cveId ?? edit?.id ?? String(tab),
    affected ? 30 : detail || edit ? 20 : tab,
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
export function liveRank(c: S["Cve"]) {
  if (c.status === "withdrawn") return 2;
  const open = c.matches.filter((m) => (m.status ?? "open") === "open");
  return open.some((m) => m.impact === "affected")
    ? 0
    : open.some((m) => m.impact === "possible")
      ? 1
      : 2;
}
