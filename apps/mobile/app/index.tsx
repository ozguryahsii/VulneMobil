import Guest from "../Guest";
import React, { useEffect, useState } from "react";
import { Alert, View, Text, ActivityIndicator, Settings } from "react-native";
import * as Apple from "expo-apple-authentication";
import * as Secure from "expo-secure-store";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Live from "../Live";
import { Api, type Proof } from "../api";
import LinkScreen, { Held } from "../LinkScreen";
import { useLink } from "../link";
import Legal from "../Legal";
import { explain } from "../failure";
import { googleIdentity } from "../google";
import SignInButtons from "../SignInButtons";
import TrialEntry, { type Target } from "../TrialEntry";
import { canceled, trialIdentity, type TrialServer } from "../trial";
import { Chase } from "../scenes";
import { theme } from "../ui";
import { clear } from "../push";
const mock =
  (__DEV__ || process.env.EXPO_PUBLIC_TRIAL === "1") &&
  process.env.EXPO_PUBLIC_MODE !== "api";
// A trial build with a server address uses that server. Without one it asks for the Mac's.
const address = process.env.EXPO_PUBLIC_API_URL;
const trial = process.env.EXPO_PUBLIC_TRIAL === "1" && !mock && !address;
const session = "vm-session";
const trialKey = "vm-trial";
let server: Target | null = null;
/** The first language of the phone that the app has. A phone with neither gets English. */
function phoneEnglish() {
  const wanted: unknown = Settings.get("AppleLanguages");
  if (!Array.isArray(wanted) || !wanted.length) return false;
  return !/^tr\b/i.test(wanted.find((l) => /^(tr|en)\b/i.test(l)) ?? "en");
}
function api(en = false) {
  const client = new Api(
    (trial ? server?.origin : address) || "",
    async () => JSON.parse((await Secure.getItemAsync(session)) || "null"),
    (s) =>
      s
        ? Secure.setItemAsync(session, JSON.stringify(s))
        : Secure.deleteItemAsync(session),
  );
  // A new account starts in this language.
  client.language = en ? "en" : "tr";
  return client;
}
async function identity(
  provider: "apple" | "google",
  nonce: string,
): Promise<Proof> {
  // Set only while a test account is in use; Apple and Google accounts are real.
  if (trial && server?.account)
    return trialIdentity(server as TrialServer, nonce);
  const token =
    provider === "apple"
      ? await Apple.signInAsync({ nonce }).then(
          (a) =>
            a.identityToken && {
              idToken: a.identityToken,
              // Lets the server withdraw our access when the account is deleted.
              ...(a.authorizationCode && {
                authorizationCode: a.authorizationCode,
              }),
            },
          (e) => {
            if (e?.code === "ERR_REQUEST_CANCELED") return null;
            throw e;
          },
        )
      : await googleIdentity(nonce);
  if (!token) throw Error(canceled);
  return token;
}
export default function Home() {
  const { screen, text, button, card, mint } = theme();
  const [guest, visit] = useState(false);
  const [en, language] = useState(phoneEnglish);
  const [legal, read] = useState(false);
  const waiting = useLink();
  const [user, set] = useState<string | null>(null);
  const client = React.useRef<Api | null>(null);
  function feed() {
    client.current = api(en);
    set("api");
  }
  useEffect(() => {
    (async () => {
      if (trial)
        server = JSON.parse((await Secure.getItemAsync(trialKey)) || "null");
      else if (!mock && (await Secure.getItemAsync(trialKey))) {
        // This phone used the Mac's server before. Its session means nothing here.
        await Secure.deleteItemAsync(session);
        await Secure.deleteItemAsync(trialKey);
      }
      if (mock) set((await AsyncStorage.getItem("active")) || "");
      else if ((!trial || server) && (await Secure.getItemAsync(session)))
        await feed();
      else set("");
    })().catch((e) => {
      set("");
      Alert.alert(String(e));
    });
  }, []);
  async function connect(next: Target) {
    server = next;
    await Secure.setItemAsync(trialKey, JSON.stringify(next));
  }
  async function login(provider: "apple" | "google") {
    if (mock)
      return Alert.alert(
        "Örnek veri",
        "Gerçek giriş için API kipini yapılandır.",
      );
    try {
      await api(en).login(provider, (nonce) => identity(provider, nonce));
      await feed();
    } catch (e) {
      if (!String(e).includes(canceled))
        Alert.alert(
          en ? "Sign-in did not finish" : "Giriş tamamlanamadı",
          // Apple's and Google's own failures say nothing about our server.
          /^(TypeError|SyntaxError|Error: \d{3} )/.test(String(e))
            ? explain(e, en)
            : en
              ? "The account could not be confirmed. Try again."
              : "Hesap doğrulanamadı. Yeniden dene.",
        );
    }
  }
  if (legal && !waiting) return <Legal en={en} back={() => read(false)} />;
  if (guest)
    return (
      <Guest mock={mock} en={en} login={() => visit(false)} client={api} />
    );
  if (user === null) return screen(<ActivityIndicator />);
  if ((__DEV__ || process.env.EXPO_PUBLIC_TRIAL === "1") && mock && user) {
    const Demo = require("../DemoScreen").default;
    return (
      <Demo
        key={user}
        user={user}
        exit={async (id: string) => {
          await AsyncStorage.setItem("active", id);
          set(id);
        }}
      />
    );
  }
  if (user === "api" && client.current)
    return (
      <Live
        identity={identity}
        api={client.current}
        exit={async () => {
          await Secure.deleteItemAsync(session);
          await clear().catch(() => {});
          client.current = null;
          set("");
        }}
      />
    );
  if (waiting && !waiting.link.ok)
    return <LinkScreen key={waiting.id} {...{ waiting, en }} />;
  return screen(
    <>
      <Held {...{ waiting, en }} />
      <View style={{ alignItems: "center", paddingTop: 25, gap: 12 }}>
        {text("VULNE  /  MOBİL", 15, mint)}
        <Text
          style={{
            fontSize: 31,
            color: "white",
            textAlign: "center",
            fontWeight: "900",
          }}
        >
          {en
            ? "Track vulnerabilities in the products you use."
            : "Kullandığın ürünlerdeki açıkları takip et."}
        </Text>
      </View>
      <Chase />
      {trial ? (
        <TrialEntry
          en={en}
          saved={server}
          browse={(next) => connect(next).then(() => visit(true))}
          login={async (next, provider) => {
            await connect(next);
            try {
              await api(en).login(provider, (nonce) =>
                identity(provider, nonce),
              );
            } catch (e) {
              if (String(e).includes(canceled)) return;
              throw e;
            }
            feed();
          }}
        />
      ) : (
        <>
          {button(
            en ? "Browse as guest" : "Misafir olarak göz at",
            () => visit(true),
            true,
          )}
          <SignInButtons login={login} />
        </>
      )}
      {mock &&
        button(
          en ? "Try demo account" : "Demo hesabıyla dene",
          async () => {
            const raw = await AsyncStorage.getItem("vm-demo-A");
            if (!raw)
              await AsyncStorage.setItem("vm-demo-A", JSON.stringify({ en }));
            await AsyncStorage.setItem("active", "A");
            set("A");
          },
          true,
        )}
      {button("Türkçe / English", () => language(!en))}
      {button(en ? "Privacy and terms" : "Gizlilik ve kullanım koşulları", () =>
        read(true),
      )}
    </>,
  );
}
