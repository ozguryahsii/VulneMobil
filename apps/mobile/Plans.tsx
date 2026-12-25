import React, { useState } from "react";
import { Alert, View } from "react-native";
import { randomUUID } from "expo-crypto";
import type { Api } from "./api";
import type { components } from "./generated";
import { Bar, Count, Laptop, Swarm } from "./scenes";
import { localTime, theme } from "./ui";
import VersionPicker from "./VersionPicker";
import { ordered, parseCount, percent, totals, upgraded } from "./planning";
type S = components["schemas"];
type Run = (work: () => Promise<unknown>) => Promise<void>;
const enc = encodeURIComponent;

/** Runs a request and returns the refusal the user can overrule, if that is the answer. */
async function attempt(run: Run, code: string, work: () => Promise<unknown>) {
  let refused = false;
  let done = false;
  await run(async () => {
    try {
      await work();
      done = true;
    } catch (e) {
      if (!String(e).includes("409 " + code)) throw e;
      refused = true;
    }
  });
  return { refused, done };
}
const badCount = (en: boolean) =>
  Alert.alert(
    en ? "Check the number of environments" : "Ortam sayısını kontrol et",
    en
      ? "Enter a whole number from 1 to 100000."
      : "1 ile 100000 arasında bir tam sayı yaz.",
  );

/** What "I'm affected" asks before the vulnerability goes on the plan. */
export function PlanForm({
  light,
  en,
  api,
  run,
  cveId,
  product,
  unit,
  close,
  saved,
}: {
  light: boolean;
  en: boolean;
  api: Api;
  run: Run;
  cveId: string;
  product: { id: string; name: string };
  unit?: S["Inventory"];
  close: () => void;
  saved: () => void;
}) {
  const { text: t, button: b, field, mint } = theme(light);
  const l = (tr: string, eng: string) => (en ? eng : tr);
  const [version, setVersion] = useState(unit?.version ?? "");
  const [count, setCount] = useState(String(unit?.environments ?? 1));
  async function save(accept = false) {
    const environments = parseCount(count);
    if (!environments) return badCount(en);
    const { refused, done } = await attempt(run, "not_affected", () =>
      api.startPlan(
        {
          cveId,
          productId: product.id,
          inventoryId: unit?.id ?? null,
          version: version.trim() || null,
          environments,
          accept,
        },
        randomUUID(),
      ),
    );
    if (done) saved();
    if (refused)
      Alert.alert(
        l(
          "Bu sürüm etkilenmiyor görünüyor",
          "This version does not look affected",
        ),
        l(
          `Kaynaklara göre ${version.trim()} etkilenen aralıkta değil. Yine de plana eklensin mi?`,
          `According to the sources, ${version.trim()} is outside the affected range. Add it to the plan anyway?`,
        ),
        [
          { text: l("Sürümü düzelt", "Correct the version"), style: "cancel" },
          { text: l("Yine de ekle", "Add anyway"), onPress: () => save(true) },
        ],
      );
  }
  return (
    <>
      {b("‹ " + l("Vazgeç", "Cancel"), close)}
      {t(cveId, 16, mint)}
      {t(product.name, 24)}
      {t(
        l(
          "Hangi sürümü, kaç ortamda kullanıyorsun?",
          "Which version do you use, and in how many environments?",
        ),
      )}
      <VersionPicker
        {...{ light, en, api }}
        productId={product.id}
        label={l("Kullandığın sürüm", "Version in use")}
        value={version}
        change={setVersion}
      />
      {t(
        l(
          "Bilmiyorsan boş bırak. Sonra Envanter'den girebilirsin.",
          "Leave empty if you don't know. You can enter it later in Inventory.",
        ),
        14,
      )}
      {field(l("Ortam sayısı", "Number of environments"), count, setCount)}
      {b(l("Plana ekle", "Add to plan"), () => save(), true)}
    </>
  );
}

export default function Plans({
  light,
  en,
  api,
  run,
  plans,
  priority,
  open,
  cheer,
}: {
  light: boolean;
  en: boolean;
  api: Api;
  run: Run;
  plans: S["Plan"][];
  priority: Record<S["Plan"]["priority"], string>;
  open: (cveId: string) => void;
  /** Called once a plan is finished. */
  cheer: () => void;
}) {
  const { text: t, button: b, card, mint } = theme(light);
  const l = (tr: string, eng: string) => (en ? eng : tr);
  const [history, show] = useState(false);
  const { todo, done } = ordered(plans);
  const sum = totals(plans);
  const bar = (part: number, whole: number) => (
    <Bar value={percent(part, whole)} color={mint} light={light} />
  );
  const tile = (count: number, label: string) => (
    <View
      style={{
        flexGrow: 1,
        flexBasis: 120,
        padding: 12,
        gap: 2,
        borderRadius: 14,
        backgroundColor: light ? "#E2EAF6" : "#1A3058",
      }}
    >
      <Count value={count}>{(n) => t(String(n), 24)}</Count>
      {t(label, 13)}
    </View>
  );
  const name = (p: S["Plan"]) =>
    p.productName + " · " + (p.version ?? l("sürüm girilmedi", "no version"));
  if (!plans.length)
    return card(
      <>
        <Laptop size={190} />
        {t(l("Planın boş", "Your plan is empty"), 20)}
        {t(
          l(
            "Bir açığın ayrıntısında “Planladım”ı veya “Etkileniyorum”u seç. Sürümünü ve ortam sayını sorar, ilerlemeni buradan takip edersin.",
            "Choose “Planned” or “I'm affected” on a vulnerability. It asks for your version and number of environments, and you track the progress here.",
          ),
        )}
      </>,
    );
  return (
    <>
      {card(
        <>
          {t(l("İlerleme", "Progress"), 20)}
          <Count value={percent(sum.fixed, sum.all)}>
            {(n) => t(l(`%${n}`, `${n}%`), 34, mint)}
          </Count>
          {bar(sum.fixed, sum.all)}
          {t(
            l(
              `${sum.all} düzeltmenin ${sum.fixed} tanesi tamam`,
              `${sum.fixed} of ${sum.all} fixes done`,
            ),
          )}
          {t(
            l(
              "Her açık, her ortam için bir düzeltme sayılır.",
              "Each vulnerability counts once per environment.",
            ),
            13,
          )}
          <View
            style={{
              display: "flex",
              flexDirection: "row",
              flexWrap: "wrap",
              gap: 10,
            }}
          >
            {tile(todo.length - sum.waiting, l("Süren", "In progress"))}
            {tile(sum.waiting, l("Yeni sürüm bekleyen", "Waiting for version"))}
            {tile(done.length, l("Tamamlanan", "Completed"))}
            {tile(sum.urgent, l("Acil", "Urgent"))}
          </View>
        </>,
        "progress",
      )}
      {sum.products.length > 1 &&
        card(
          <>
            {t(l("Ürünlere göre", "By product"), 20)}
            {sum.products.map((p) => (
              <View key={p.id} style={{ gap: 6 }}>
                {t(`${p.name} · ${p.fixed} / ${p.all}`, 14)}
                {bar(p.fixed, p.all)}
              </View>
            ))}
          </>,
          "products",
        )}
      {upgraded(done).map((p) =>
        card(
          <>
            {t(l("Yeni sürümündeki açıklar", "In your new version"), 20)}
            {t(
              l(
                `${p.productName} ${p.newVersion} sürümünü etkileyen ${p.newVersionCveCount} açık var. Plana eklemek için aç.`,
                `${p.newVersionCveCount} open vulnerabilities affect ${p.productName} ${p.newVersion}. Open one to add it to the plan.`,
              ),
            )}
            {p.newVersionCveIds.map((id) => (
              <View key={id}>{b(id, () => open(id))}</View>
            ))}
          </>,
          "new-" + p.inventoryId,
        ),
      )}
      {!!todo.length && t(l("Yapılacaklar", "To do"), 20)}
      {todo.map((p) =>
        card(
          <>
            {t(p.cveId, 14, mint)}
            {t(p.title, 18)}
            {t(name(p) + " · " + priority[p.priority])}
            {t(
              l(
                `${p.fixed} / ${p.environments} ortamda giderildi`,
                `Fixed in ${p.fixed} of ${p.environments} environments`,
              ),
            )}
            <Swarm fixed={p.fixed} all={p.environments} color={mint} />
            {p.cveStatus === "withdrawn"
              ? t(
                  l(
                    "Bu kayıt geri çekildi. Plandan çıkarabilirsin.",
                    "This record was withdrawn. You can remove it.",
                  ),
                )
              : p.impact === "excluded" || p.impact === "none"
                ? t(
                    l(
                      "Kaynaklara göre bu sürüm etkilenmiyor.",
                      "According to the sources, this version is not affected.",
                    ),
                  )
                : null}
            <Actions
              key={p.revision}
              {...{ light, en, api, run, cheer, plan: p }}
            />
            {b(
              l("Ayrıntılar", "Details"),
              () => open(p.cveId),
              false,
              undefined,
              p.cveId,
            )}
            {b(l("Plandan çıkar", "Remove from plan"), () =>
              Alert.alert(
                l("Plandan çıkarılsın mı?", "Remove from the plan?"),
                p.cveId + " · " + name(p),
                [
                  { text: l("Vazgeç", "Cancel"), style: "cancel" },
                  {
                    text: l("Çıkar", "Remove"),
                    style: "destructive",
                    onPress: () =>
                      run(() => api.call("plans/" + enc(p.id), "DELETE")),
                  },
                ],
              ),
            )}
          </>,
          p.id,
        ),
      )}
      {!!done.length &&
        b(l("Tamamlananlar", "Completed") + " · " + done.length, () =>
          show(!history),
        )}
      {history &&
        done.map((p) =>
          card(
            <>
              {t(p.cveId, 14, mint)}
              {t(p.title, 18)}
              {t(
                p.newVersion
                  ? name(p) + " → " + p.newVersion
                  : name(p) + " · " + l("sürüm değişmedi", "version unchanged"),
              )}
              {t(
                l(
                  `${p.environments} ortamda giderildi`,
                  `Fixed in ${p.environments} environments`,
                ) +
                  " · " +
                  localTime(p.completedAt!, en),
                14,
              )}
            </>,
            p.id,
          ),
        )}
    </>
  );
}

/** Marks progress, then asks for the new version once every environment is done. */
function Actions({
  light,
  en,
  api,
  run,
  plan,
  cheer,
}: {
  light: boolean;
  en: boolean;
  api: Api;
  run: Run;
  plan: S["Plan"];
  cheer: () => void;
}) {
  const { text: t, button: b, field } = theme(light);
  const l = (tr: string, eng: string) => (en ? eng : tr);
  const [version, setVersion] = useState("");
  const [editing, edit] = useState(false);
  const [all, setAll] = useState(String(plan.environments));
  const [part, setPart] = useState(String(plan.fixed));
  const save = (change: Partial<S["PlanEdit"]>) =>
    api.call<S["Plan"]>("plans/" + enc(plan.id), "PATCH", {
      environments: plan.environments,
      fixed: plan.fixed,
      revision: plan.revision,
      ...change,
    });
  const mark = (fixed: number) => run(() => save({ fixed }));
  async function finish(newVersion: string | null, accept = false) {
    let result: S["Plan"] | undefined;
    const { refused } = await attempt(run, "still_affected", async () => {
      result = await save({ complete: true, newVersion, accept });
    });
    if (refused)
      Alert.alert(
        l("Bu sürüm de etkileniyor", "This version is affected too"),
        l(
          `${newVersion} hâlâ ${plan.cveId} kapsamında.`,
          `${newVersion} is still covered by ${plan.cveId}.`,
        ) +
          fixedIn(" ") +
          l(
            " Yine de bu sürüme geçtiysen plan yeni sürüm için baştan başlar.",
            " If you did move to it, the plan starts over for the new version.",
          ),
        [
          { text: l("Sürümü düzelt", "Correct the version"), style: "cancel" },
          {
            text: l("Yine de kaydet", "Save anyway"),
            onPress: () => finish(newVersion, true),
          },
        ],
      );
    else if (result?.status === "done")
      Alert.alert(
        l("Plan tamamlandı", "Plan completed"),
        result.newVersion
          ? result.newVersionCveCount
            ? l(
                `Envanterin ${result.newVersion} oldu. Bu sürümü etkileyen ${result.newVersionCveCount} açık daha var, planın üstünde listelendi.`,
                `Your inventory now says ${result.newVersion}. ${result.newVersionCveCount} more vulnerabilities affect it, listed at the top of the plan.`,
              )
            : l(
                `Envanterin ${result.newVersion} oldu. Yeni açıklar bundan sonra bu sürüme göre değerlendirilecek.`,
                `Your inventory now says ${result.newVersion}. New vulnerabilities are checked against it from now on.`,
              )
          : l(
              "Sürümün değişmedi, açık giderildi olarak kaydedildi.",
              "Your version is unchanged and the vulnerability is marked as fixed.",
            ),
        [{ text: l("Tamam", "OK"), onPress: cheer }],
      );
  }
  const fixedIn = (before = "") =>
    plan.fixedVersions.length
      ? before +
        l("Düzeltilen sürüm: ", "Fixed in: ") +
        plan.fixedVersions.join(", ") +
        "."
      : "";
  if (editing)
    return (
      <>
        {field(l("Toplam ortam", "Total environments"), all, setAll)}
        {field(l("Giderilen ortam", "Fixed environments"), part, setPart)}
        {b(
          l("Sayıları kaydet", "Save numbers"),
          () => {
            const environments = parseCount(all);
            const fixed = part.trim() === "0" ? 0 : parseCount(part);
            if (!environments || fixed === null) return badCount(en);
            if (fixed > environments)
              return Alert.alert(
                l(
                  "Giderilen ortam toplamdan fazla olamaz",
                  "Fixed environments cannot exceed the total",
                ),
              );
            run(async () => {
              await save({ environments, fixed });
              edit(false);
            });
          },
          true,
        )}
        {b(l("Vazgeç", "Cancel"), () => edit(false))}
      </>
    );
  if (plan.fixed === plan.environments)
    return (
      <>
        {t(
          l(
            "Tüm ortamlar tamam. Şimdi hangi sürümü kullanıyorsun?",
            "All environments are done. Which version do you use now?",
          ),
          18,
        )}
        {!!plan.fixedVersions.length && t(fixedIn(), 14)}
        <VersionPicker
          {...{ light, en, api }}
          productId={plan.productId}
          label={l("Yeni sürüm", "New version")}
          value={version}
          change={setVersion}
        />
        {b(
          l("Planı tamamla", "Complete the plan"),
          () =>
            version.trim()
              ? finish(version.trim())
              : Alert.alert(
                  l("Yeni sürümü yaz", "Enter the new version"),
                  l(
                    "Sürümü değiştirmeden giderdiysen “Sürüm değişmedi”yi seç.",
                    "If you fixed it without changing the version, choose “Version unchanged”.",
                  ),
                ),
          true,
        )}
        {b(l("Sürüm değişmedi", "Version unchanged"), () => finish(null))}
        {b(l("Geri al", "Undo one"), () => mark(plan.fixed - 1))}
      </>
    );
  return (
    <>
      {b(
        l("1 ortam daha giderildi", "One more fixed"),
        () => mark(plan.fixed + 1),
        true,
        undefined,
        plan.cveId,
      )}
      {plan.environments - plan.fixed > 1 &&
        b(l("Hepsi giderildi", "All fixed"), () => mark(plan.environments))}
      {plan.fixed > 0 &&
        b(l("Geri al", "Undo one"), () => mark(plan.fixed - 1))}
      {b(l("Sayıları düzenle", "Edit numbers"), () => edit(true))}
    </>
  );
}
