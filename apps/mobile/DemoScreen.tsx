import AlertSettings from "./AlertSettings";
import React, { useState, useEffect, useMemo, useRef } from "react";
import { View, Alert, Linking } from "react-native";
import Storage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import LinkScreen from "./LinkScreen";
import { dismiss, useLink } from "./link";
import { Laptop, Lurker, Severity } from "./scenes";
import { theme } from "./ui";
import {
  fresh,
  change,
  record,
  evaluate,
  active,
  delivery,
  rank,
  shelf,
  versionsOf,
  State,
  Unit,
} from "./demo";

export default function Demo({
  user,
  exit,
}: {
  user: string;
  exit: (id: string) => Promise<void>;
}) {
  const key = "vm-demo-" + user;
  const [a, set] = useState(fresh);
  const [ready, readySet] = useState(false);
  const [tab, go] = useState(0),
    [detail, open] = useState(0),
    [q, search] = useState(""),
    [filter, filters] = useState(false),
    [fav, favs] = useState(false),
    [fixed, fix] = useState(false),
    [mine, scope] = useState(false);
  const [extra, options] = useState<string[]>([]);
  const [edit, editing] = useState<Unit | null>(null);
  const link = useLink();
  const source = useMemo(() => shelf(a.en), [a.en]);
  const [undo, undoSet] = useState(0);
  const writes = useRef(Promise.resolve());
  const current = useRef(a);
  useEffect(() => {
    Storage.getItem(key)
      .then((raw) => {
        const state: State = { ...fresh(), ...JSON.parse(raw || "{}") };
        current.current = state;
        set(state);
        scope(false);
        readySet(true);
      })
      .catch(() => Alert.alert("Yerel veri okunamadı"));
  }, []);
  function save(update: Partial<State>) {
    const next = change(current.current, update);
    current.current = next;
    set(next);
    writes.current = writes.current
      .then(() => Storage.setItem(key, JSON.stringify(next)))
      .catch(() => Alert.alert("Kayıt başarısız"));
  }
  const {
    text: t,
    button: b,
    card,
    screen,
    field,
    tabs,
    mint,
  } = theme(a.light);
  const l = (tr: string, en: string) => (a.en ? en : tr);
  const product = l("Örnek Bulut Geçidi", "Sample Cloud Gateway");
  const titles = [
    l("Akış", "Feed"),
    l("Envanter", "Inventory"),
    l("Uyarılar", "Alerts"),
    l("Hesap", "Account"),
  ];
  // Installations of the sample gateway. Others came through a link.
  const own = a.units.filter((u) => !u.product);
  const badge = t(
    "VULNEMOBİL    /    DEMO " +
      user +
      "   •   " +
      l("Örnek veri", "Sample data"),
    13,
    mint,
  );
  const remove = (id: number) => {
    save({ units: a.units.filter((u) => u.id !== id) });
    undoSet(0);
  };
  const unit = (): Unit => ({
    id: Date.now(),
    version: "",

    muted: false,
  });
  function add() {
    if (current.current.units.some((u) => !u.product)) return;
    const u = unit();
    save({ units: [u], intro: false });
    undoSet(u.id);
    scope(false);
    search("");
  }
  const status = {
    affected: l("Etkileniyor", "Affected"),
    possible: l(
      "Etkilenebilir · Sürümünü doğrula",
      "Possibly affected · Check version",
    ),
    excluded: l("Etkilenmiyor", "Excluded"),
    none: "—",
  };
  const label = {
    urgent: l("Acil", "Urgent"),
    high: l("Yüksek", "High"),
    check: l("Kontrol et", "Check"),
    review: l("İncele", "Review"),
    info: l("Bilgi", "Info"),
  };
  function risk(u: Unit, id: number) {
    const d = evaluate(a, u, id);
    return t(
      (u.version || "?") +
        "  ·  " +
        status[d.impact] +
        "  /  " +
        label[d.priority],
      16,
      d.priority === "urgent" ? (a.light ? "#A90023" : "#FF8089") : mint,
    );
  }
  const get = (id: number) => record(id, a.patch, a.en, a.scenario, a.kev);
  const rows = (a.second ? [2, 1] : [1]).map(get);
  const names = [
    l("Aktif istismar", "Known exploitation"),
    l("Kritik · CVSS ≥ 9", "Critical · CVSS ≥ 9"),
    l("Son 24 saat", "Last 24 hours"),
    "Demo Labs",
    product,
  ];
  const sections = [
    l("Seni etkileyenler", "Affecting you"),
    l("Etkiliyor mu, belli değil", "Not clear if you are affected"),
    l("Genel akış", "General feed"),
  ];
  const group = (c: (typeof rows)[number]) =>
    rank(a, Number(c.cveId.slice(-1)));
  const matched = (s: string) =>
    s.toLocaleLowerCase().includes(q.trim().toLocaleLowerCase());
  const visible = rows
    .filter(
      (c) =>
        (!mine || group(c) < 2 || a.follow) &&
        (!extra.includes("0") || c.kev === true) &&
        (!extra.includes("1") || c.cvss.some((v) => v.score >= 9)) &&
        (!extra.includes("2") ||
          Date.parse(c.publishedAt) > a.now - 86400000) &&
        (!extra.includes("3") || c.sources.some((s) => s.id === "demo")) &&
        (!extra.includes("4") ||
          c.products.some((p) => p.productId === "demo")) &&
        matched(c.title + " Demo Labs " + product + c.cveId) &&
        (!fav || a.saved.includes(Number(c.cveId.slice(-1)))) &&
        (!fixed || c.remediation.status === "fixed"),
    )
    .sort((x, y) => group(x) - group(y));
  if (!ready) return screen(badge);
  if (link)
    return (
      <LinkScreen
        key={link.id}
        {...{ source }}
        waiting={link}
        en={a.en}
        light={a.light}
        account={{
          api: {
            // The only request of the form: the versions to choose from.
            call: async <T,>(path: string) =>
              ({
                source: "releases",
                versions: versionsOf(path.split("/")[1]),
              }) as T,
          },
          save: (p, version, platform) => {
            save({
              units: [
                ...current.current.units,
                {
                  ...unit(),
                  product: { id: p.id, name: p.name },
                  version: version ?? "",
                  platform: platform ?? undefined,
                },
              ],
              intro: false,
            });
            dismiss();
            editing(null);
            open(0);
            go(1);
          },
          follow: (p) =>
            b(
              a.follows.includes(p.id)
                ? "✓ " + l("Takip ediliyor", "Following")
                : l("Takip et", "Follow"),
              () =>
                save({
                  follows: a.follows.includes(p.id)
                    ? a.follows.filter((x) => x !== p.id)
                    : [...a.follows, p.id],
                }),
            ),
        }}
      />
    );
  if (a.intro)
    return screen(
      <>
        {badge}
        {t(
          l("Hangi ürünleri kullanıyorsun?", "Which products do you use?"),
          30,
        )}
        {field(l("Ürün ara", "Search products"), q, search)}
        {matched(product) && b("+  " + product, add, true)}
        {b(l("Şimdilik atla", "Skip"), () => {
          save({ intro: false });
          search("");
        })}
        {b("Türkçe / English", () => save({ en: !a.en }))}
      </>,
    );
  const toggle = (s: string, v: boolean, f: () => void) =>
    b((v ? "✓  " : "○  ") + s, f);
  const actions =
    undo && a.units.some((u) => u.id === undo)
      ? card(
          <>
            {t(l("Takibe alındı", "Following"), 18, mint)}
            {b(l("Sürüm ekle", "Add version"), () =>
              editing(a.units.find((u) => u.id === undo)!),
            )}
            {b(l("Geri al", "Undo"), () => remove(undo))}
            {t(
              l(
                "Örnek uyarı • Kontrol etmen gereken yeni bir uyarı var.",
                "Example • A new alert needs your attention.",
              ),
            )}
            {b(l("Bildirimleri aç", "Enable alerts"), async () => {
              const p = await Notifications.getPermissionsAsync();
              if (!p.canAskAgain && !p.granted) await Linking.openSettings();
              else if (!p.granted)
                await Notifications.requestPermissionsAsync();
              undoSet(0);
            })}
          </>,
        )
      : null;
  if (edit)
    return screen(
      <>
        {badge}
        {t(edit.product?.name ?? product, 25)}
        {field(l("Sürüm", "Version"), edit.version, (version) =>
          editing({ ...edit, version }),
        )}
        {(["internet", "critical"] as const).map((k) => (
          <View key={k}>
            {b(
              (k === "internet"
                ? l("İnternete açık", "Internet facing")
                : l("İş için kritik", "Business critical")) +
                " · " +
                (edit[k] === undefined
                  ? l("Bilmiyorum", "Unknown")
                  : edit[k]
                    ? l("Evet", "Yes")
                    : l("Hayır", "No")),
              () =>
                editing({
                  ...edit,
                  [k]:
                    edit[k] === undefined ? true : edit[k] ? false : undefined,
                }),
            )}
          </View>
        ))}
        {toggle(l("Sessize al", "Mute"), edit.muted, () =>
          editing({ ...edit, muted: !edit.muted }),
        )}
        {b(
          l("Kaydet", "Save"),
          () => {
            save({
              units: [
                ...a.units.filter((u) => u.id !== edit.id),
                {
                  ...edit,
                  version: edit.version.trim(),
                  findings:
                    a.units.find((u) => u.id === edit.id)?.version ===
                    edit.version.trim()
                      ? edit.findings
                      : undefined,
                },
              ],
            });
            editing(null);
            undoSet(0);
          },
          true,
        )}
        {b(l("Vazgeç", "Cancel"), () => editing(null))}
      </>,
    );
  const c = get(detail);
  const bookmark = (id: number) =>
    toggle(l("Kaydet", "Bookmark"), a.saved.includes(id), () =>
      save({
        saved: a.saved.includes(id)
          ? a.saved.filter((x) => x !== id)
          : [...a.saved, id],
      }),
    );
  const score = (id: number) =>
    id === 2 ? "CVSS 9.4" : "CVSS · " + l("Henüz puanlanmadı", "Unrated");
  const scenarios = {
    normal: l("Normal", "Normal"),
    outage: l(
      "Kaynağa ulaşılamıyor · Son bilinen kayıtlar",
      "Source offline · Last known data",
    ),
    conflicting: l("Kaynaklar çelişiyor", "Conflicting sources"),
    workaround_only: l("Geçici önlem var", "Workaround available"),
    unverified: l("Çözüm doğrulanmadı", "Unverified fix"),
    wont_fix: l("Yama planlanmıyor", "No fix planned"),
    withdrawn: l("Kayıt geri çekildi", "Record withdrawn"),
  };
  const solution = (id: number) =>
    id === 2 && a.scenario !== "normal" && a.scenario !== "outage"
      ? scenarios[a.scenario]
      : id === 2 && a.patch
        ? l("Yama var · 4.2.4", "Patch available · 4.2.4")
        : l("Henüz doğrulanmış bir çözüm yok.", "No verified fix yet.");
  function finding(u: Unit) {
    const f = u.findings?.[detail];
    function mark(status?: "resolved" | "excluded" | "deferred") {
      const findings = { ...u.findings };
      if (status)
        findings[detail] = {
          status,
          at: a.now,
          until: status === "deferred" ? a.now + 3600000 : undefined,
        };
      else delete findings[detail];
      save({
        units: a.units.map((x) => (x.id === u.id ? { ...u, findings } : x)),
      });
    }
    if (evaluate(a, u, detail).priority === "info") return null;
    return active(a, u, detail) ? (
      <>
        {b(l("Giderdim", "Resolved"), () => mark("resolved"))}
        {b(l("Beni etkilemiyor", "Does not affect me"), () => mark("excluded"))}
        {b(l("1 saat ertele", "Snooze 1h"), () => mark("deferred"))}
      </>
    ) : f ? (
      <>
        {t(
          (f.status === "resolved"
            ? l("Giderildi", "Resolved")
            : f.status === "excluded"
              ? l("Etkilemiyor", "Dismissed")
              : l("Ertelendi", "Deferred")) +
            " · " +
            new Date(f.until ?? f.at).toLocaleString(),
        )}
        {b(l("Yeniden aç", "Reopen"), () => mark())}
      </>
    ) : null;
  }
  const events = card(
    <>
      {t(l("Demo olayları", "Demo events"), 20)}
      {b(l("Yeni CVE yayımla", "Publish new CVE"), () => {
        save({ second: true });
        go(0);
        open(2);
      })}
      {a.second &&
        b(l("Üretici yama yayımladı", "Publish patch"), () =>
          save({ patch: true, scenario: "normal" }),
        )}
      {a.second && (
        <>
          {toggle(l("Bilinen istismar", "Known exploitation"), a.kev, () =>
            save({ kev: !a.kev }),
          )}
          {b(
            l("Kaynak durumu", "Source state") + " · " + scenarios[a.scenario],
            () => {
              const keys = Object.keys(scenarios) as State["scenario"][];
              save({
                scenario: keys[(keys.indexOf(a.scenario) + 1) % keys.length],
                patch: false,
              });
            },
          )}
        </>
      )}
      {b(l("1 saat ilerlet", "Advance 1h"), () =>
        save({ now: a.now + 3600000 }),
      )}
      {b(l("Başa al", "Reset"), () => {
        save(fresh());
        options([]);
        filters(false);
        open(0);
        go(0);
        search("");
        scope(false);
        favs(false);
        fix(false);
        undoSet(0);
      })}
    </>,
  );
  const waiting = a.events.some((e) => !e.read && e.until <= a.now);
  const nav = tabs(
    titles.map((s, i) => s + (i === 2 && waiting ? " •" : "")),
    tab,
    (i) => {
      open(0);
      go(i);
    },
  );
  return screen(
    <>
      {badge}
      {a.scenario === "outage" && t(scenarios.outage)}
      {actions}
      {detail ? (
        <>
          {b("‹  " + titles[tab], () => open(0))}
          {t(product, 18)}
          {t(c.cveId, 16, mint)}
          {t(c.title, 27)}
          {card(
            <>
              {t(l("Beni etkiliyor mu?", "Am I affected?"), 21)}
              {t(product + " · 4.2.0 ≤ v < 4.2.4")}
              {own.map((u) => (
                <View key={u.id} style={{ gap: 10 }}>
                  {risk(u, detail)}
                  {finding(u)}
                  {t(
                    l("Beyan ettiğin sürüme göre", "Based on your version") +
                      (u.internet
                        ? l(" · İnternete açık", " · Internet facing")
                        : "") +
                      (u.critical ? l(" · Kritik", " · Critical") : ""),
                  )}
                  {b(l("Düzenle", "Edit"), () => editing(u))}
                </View>
              ))}
              {!own.length && (
                <>
                  {b(l("Kullanıyorum", "I use this"), add, true)}
                  {toggle(l("Sadece takip et", "Follow only"), a.follow, () =>
                    save({ follow: !a.follow }),
                  )}
                </>
              )}
            </>,
          )}
          {card(
            <>
              {t(l("Ne olabilir?", "Potential impact"), 20)}
              {t(c.summary)}
              {t(score(detail) + "  •  EPSS —  •  KEV " + (c.kev ? "✓" : "—"))}
              <Severity score={c.cvss[0]?.score} light={a.light} />
            </>,
          )}
          {card(
            <>
              {t(l("Nasıl gideririm?", "How to resolve"), 20)}
              {t(solution(detail))}
              {t("Demo Labs · " + c.remediation.checkedAt)}
              {c.remediation.workarounds.map((w) => (
                <View key={w}>{t(w)}</View>
              ))}
              {c.remediation.status === "fixed"
                ? t(
                    [
                      ...c.remediation.steps,
                      ...c.remediation.verification,
                      "DEMO • " + product,
                    ].join("\n"),
                  )
                : detail === 2 &&
                  c.status !== "withdrawn" &&
                  toggle(
                    l("Çözüm gelince bildir", "Notify on fix"),
                    a.watch,
                    () => save({ watch: !a.watch }),
                  )}
            </>,
          )}
          {bookmark(detail)}
          {events}
        </>
      ) : (
        <>
          {t(titles[tab], 32)}
          {tab === 0 && (
            <>
              {t(new Date(a.now).toLocaleString() + " • DEMO", 14, mint)}
              {field(
                l("CVE veya ürün ara", "Search CVE or product"),
                q,
                search,
              )}
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {b(l("Tüm açıklar", "All"), () => scope(false), !mine)}
                {b(
                  l("Benim ürünlerim", "My products"),
                  () => scope(true),
                  mine,
                )}
                {b(
                  l("Filtre", "Filter") +
                    " · " +
                    (+fav + +fixed + extra.length),
                  () => filters(!filter),
                )}
              </View>
              {filter &&
                card(
                  <>
                    {toggle(l("Kaydettiklerim", "Bookmarks"), fav, () =>
                      favs(!fav),
                    )}
                    {toggle(l("Yama var", "Patched"), fixed, () => fix(!fixed))}
                    {names.map((name, i) => (
                      <View key={i}>
                        {toggle(name, extra.includes(String(i)), () =>
                          options(
                            extra.includes(String(i))
                              ? extra.filter((x) => x !== String(i))
                              : [...extra, String(i)],
                          ),
                        )}
                      </View>
                    ))}
                    {b(l("Temizle", "Clear"), () => {
                      options([]);
                      favs(false);
                      fix(false);
                      search("");
                    })}
                  </>,
                )}
              {!visible.length &&
                t(
                  mine && !own.length && !a.follow
                    ? l("Henüz ürün eklemedin.", "No products yet.")
                    : l("Filtreye uygun kayıt yok.", "No results."),
                )}
              {visible.map((row, index) => {
                const id = Number(row.cveId.slice(-1));
                const first =
                  !index || group(visible[index - 1]) !== group(row);
                const entry = card(
                  <>
                    {t(product, 18)}
                    {t(row.cveId, 14, mint)}
                    {t(row.title, 22)}
                    {t(score(id))}
                    <Severity score={row.cvss[0]?.score} light={a.light} />
                    {own.map((u) => (
                      <View key={u.id}>{risk(u, id)}</View>
                    ))}
                    {t(solution(id))}
                    {b(
                      l("Ayrıntılar", "Details") + "  ›",
                      () => open(id),
                      true,
                    )}
                    {!own.length && b(l("Kullanıyorum", "I use this"), add)}
                    {bookmark(id)}
                  </>,
                );
                return (
                  <React.Fragment key={id}>
                    {first && t(sections[group(row)], 19)}
                    {entry}
                  </React.Fragment>
                );
              })}
              {events}
            </>
          )}
          {tab === 1 && (
            <>
              {!a.units.length && (
                <>
                  <Laptop size={190} />
                  {t(l("Envanter boş", "Empty inventory"))}
                </>
              )}
              {a.units.map((u) =>
                card(
                  <>
                    {t(u.product?.name ?? product, 20)}
                    {u.product ? (
                      t(
                        [
                          u.version || l("sürüm girilmedi", "no version"),
                          u.platform,
                        ]
                          .filter(Boolean)
                          .join(" · "),
                      )
                    ) : (
                      <>
                        {risk(u, a.second ? 2 : 1)}
                        {t(
                          l("Açık bulgular", "Open findings") +
                            " · " +
                            (a.second ? [1, 2] : [1]).filter((id) =>
                              active(a, u, id),
                            ).length,
                        )}
                      </>
                    )}
                    {b(l("Düzenle", "Edit"), () => editing(u))}
                    {b(l("Takibi bırak", "Remove"), () => remove(u.id))}
                  </>,
                  u.id,
                ),
              )}
              {b(
                own.length
                  ? l("Başka kurulum ekle", "Add another installation")
                  : "+ " + product,
                () => (own.length ? editing(unit()) : add()),
                true,
              )}
            </>
          )}
          {tab === 2 && (
            <>
              {!a.events.length && (
                <>
                  <Laptop size={190} happy />
                  {t(l("Uyarı yok", "No alerts"))}
                </>
              )}
              {a.events.map((e) => {
                const update = (patch: Partial<typeof e>) =>
                  save({
                    events: a.events.map((x) =>
                      x === e ? { ...x, ...patch } : x,
                    ),
                  });
                return card(
                  <>
                    <View
                      style={{
                        display: "flex",
                        flexDirection: "row",
                        justifyContent: "space-between",
                        alignItems: "center",
                      }}
                    >
                      {t(
                        (e.read ? "✓ " : "● ") +
                          record(e.id, a.patch, a.en).cveId,
                        17,
                        mint,
                      )}
                      {!e.read && <Lurker />}
                    </View>
                    {t(
                      e.key === "exploited"
                        ? l(
                            "Doğrulanmış aktif istismar",
                            "Confirmed exploitation",
                          )
                        : e.key === "general"
                          ? l(
                              "Genel akış · CVSS 9,4",
                              "General feed · CVSS 9.4",
                            )
                          : e.key === "patch"
                            ? solution(2)
                            : e.key === "check"
                              ? status.possible
                              : label[e.key as keyof typeof label],
                    )}
                    {t(
                      l("Bildirim", "Delivery") +
                        " · " +
                        {
                          off: l("Yalnız uygulamada", "Inbox only"),
                          now: l("Anında", "Immediate"),
                          later: l(
                            "Sessiz saatlerden sonra",
                            "After quiet hours",
                          ),
                          digest: l("Günlük özet", "Daily digest"),
                        }[delivery(a, e.key)],
                    )}
                    {e.exploitation &&
                      e.key !== "exploited" &&
                      a.kev &&
                      t(
                        l(
                          "Doğrulanmış aktif istismar",
                          "Confirmed exploitation",
                        ),
                        16,
                        mint,
                      )}
                    {e.until > a.now && t(new Date(e.until).toLocaleString())}
                    {b(l("Kaydı aç", "Open"), () => {
                      update({ read: true });
                      open(e.id);
                    })}
                    {b(l("1 saat ertele", "Snooze 1h"), () =>
                      update({ read: false, until: a.now + 3600000 }),
                    )}
                  </>,
                  e.key,
                );
              })}
            </>
          )}
          {tab === 3 && (
            <>
              {b("Türkçe / English", () => save({ en: !a.en }))}
              <AlertSettings
                light={a.light}
                en={a.en}
                value={a.generalMinCvss}
                verify={a.verifyCritical}
                exploited={a.activeExploitation}
                save={save}
              />
              {toggle(l("Açık görünüm", "Light mode"), a.light, () =>
                save({ light: !a.light }),
              )}
              {t(
                l(
                  "Bildirim tercihleri · önizleme",
                  "Notification preferences · preview",
                ),
                18,
              )}
              {b(
                [
                  l("Acil ve yüksek", "Urgent and high"),
                  l("Yalnız acil", "Urgent only"),
                  l("Günlük özet", "Daily digest"),
                  l("Kapalı", "Off"),
                  l("Tüm eşleşmeler", "All matches"),
                ][a.mode],
                () => save({ mode: (a.mode + 1) % 5 }),
              )}
              {b(
                l("Sessiz saatler", "Quiet hours") +
                  " " +
                  a.start +
                  " – " +
                  a.end,
                () => save({ start: (a.start + 1) % 24 }),
              )}
              {b(l("Bitiş saati", "End hour") + " · " + a.end, () =>
                save({ end: (a.end + 1) % 24 }),
              )}
              {toggle(
                l("Takip ettiğim çözümler", "Tracked solutions"),
                a.solutions,
                () => save({ solutions: !a.solutions }),
              )}
              {toggle(
                l("Acil uyarılara izin ver", "Allow urgent"),
                a.bypass,
                () => save({ bypass: !a.bypass }),
              )}
              {events}
              {b(l("Hesap değiştir", "Switch account"), async () => {
                await writes.current;
                await exit(user === "A" ? "B" : "A");
              })}
              {b(l("Çıkış yap", "Sign out"), async () => {
                await writes.current;
                await exit("");
              })}
              {b(l("Demo hesabını sil", "Delete demo account"), () =>
                Alert.alert(l("Silinsin mi?", "Delete?"), "", [
                  { text: l("Vazgeç", "Cancel") },
                  {
                    text: l("Sil", "Delete"),
                    style: "destructive",
                    onPress: async () => {
                      await writes.current;
                      await Storage.removeItem(key);
                      await exit("");
                    },
                  },
                ]),
              )}
            </>
          )}
        </>
      )}
    </>,
    nav,
    String(tab) + "-" + detail,
    detail ? 20 : tab,
  );
}
