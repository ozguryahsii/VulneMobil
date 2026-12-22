import Guest from "../Guest";
import React, { useEffect, useState } from "react";
import { Alert, View, Text, Image, ActivityIndicator } from "react-native";
import * as Apple from "expo-apple-authentication";
import {
  GoogleSignin,
  GoogleSigninButton,
  isSuccessResponse,
} from "@react-native-google-signin/google-signin";
import * as Secure from "expo-secure-store";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Live from "../Live";
import { Api } from "../api";
import TrialEntry, { type Saved } from "../TrialEntry";
import { trialIdentity, type TrialServer } from "../trial";
import { theme } from "../ui";
const mock =
  (__DEV__ || process.env.EXPO_PUBLIC_TRIAL === "1") &&
  process.env.EXPO_PUBLIC_MODE !== "api";
const trial = process.env.EXPO_PUBLIC_TRIAL === "1" && !mock;
const session = "vm-session";
const trialKey = "vm-trial";
let server: (Saved & Partial<TrialServer>) | null = null;
const api = () =>
  new Api(
    (trial ? server?.origin : process.env.EXPO_PUBLIC_API_URL) || "",
    async () => JSON.parse((await Secure.getItemAsync(session)) || "null"),
    (s) =>
      s
        ? Secure.setItemAsync(session, JSON.stringify(s))
        : Secure.deleteItemAsync(session),
  );
async function identity(
  provider: "apple" | "google",
  nonce: string,
): Promise<string> {
  if (trial) {
    if (!server?.account) throw Error("401");
    return trialIdentity(server as TrialServer, nonce);
  }
  if (provider === "apple") {
    const a = await Apple.signInAsync({ nonce });
    if (a.identityToken) return a.identityToken;
  } else {
    if (!process.env.EXPO_PUBLIC_GOOGLE_IOS_ID)
      throw Error("Google iOS ID eksik");
    GoogleSignin.configure({
      iosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_ID,
    });
    const g = await GoogleSignin.signIn();
    if (isSuccessResponse(g) && g.data.idToken) return g.data.idToken;
  }
  throw Error("Giriş iptal edildi");
}
export default function Home() {
  const { screen, text, button, card, mint } = theme();
  const [guest, visit] = useState(false);
  const [en, language] = useState(false);
  const [user, set] = useState<string | null>(null);
  const client = React.useRef<Api | null>(null);
  function feed() {
    client.current = api();
    set("api");
  }
  useEffect(() => {
    (async () => {
      if (trial)
        server = JSON.parse((await Secure.getItemAsync(trialKey)) || "null");
      if (mock) set((await AsyncStorage.getItem("active")) || "");
      else if ((!trial || server) && (await Secure.getItemAsync(session)))
        await feed();
      else set("");
    })().catch((e) => {
      set("");
      Alert.alert(String(e));
    });
  }, []);
  async function connect(next: Saved & Partial<TrialServer>) {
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
      await api().login(provider, (nonce) => identity(provider, nonce));
      await feed();
    } catch (e) {
      Alert.alert("Giriş tamamlanamadı", String(e));
    }
  }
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
          client.current = null;
          set("");
        }}
      />
    );
  return screen(
    <>
      <View style={{ alignItems: "center", paddingTop: 25, gap: 12 }}>
        {text("VULNE  /  MOBİL", 15, mint)}
        <Text
          style={{
            fontSize: 32,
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
      <View
        style={{
          width: "100%",
          aspectRatio: 1,
          overflow: "hidden",
          marginVertical: "auto",
        }}
      >
        <Image
          source={require("../../../assets/welcome.png")}
          accessible={false}
          resizeMode="contain"
          style={{
            width: "100%",
            height: "200%",
            position: "absolute",
            top: "-40%",
          }}
        />
      </View>
      {trial ? (
        <TrialEntry
          en={en}
          saved={server}
          browse={(next) => connect(next).then(() => visit(true))}
          login={async (next) => {
            await connect(next);
            await api().login("apple", (nonce) => identity("apple", nonce));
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
          <Apple.AppleAuthenticationButton
            buttonType={Apple.AppleAuthenticationButtonType.CONTINUE}
            buttonStyle={Apple.AppleAuthenticationButtonStyle.WHITE}
            cornerRadius={12}
            style={{ height: 50 }}
            onPress={() => login("apple")}
          />
          <GoogleSigninButton
            style={{ width: "100%", height: 54 }}
            size={GoogleSigninButton.Size.Wide}
            onPress={() => login("google")}
          />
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
        Alert.alert(
          en ? "Development version" : "Geliştirme sürümü",
          en
            ? "Demo data stays on this device. Use sample data only. Release terms are pending."
            : "Demo kayıtları cihazda tutulur. Gerçek envanter bilgisi girmeyin. Yayın koşulları henüz hazır değil.",
        ),
      )}
    </>,
  );
}
