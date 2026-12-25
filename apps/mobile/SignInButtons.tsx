import React from "react";
import * as Apple from "expo-apple-authentication";
import { GoogleSigninButton } from "@react-native-google-signin/google-signin";
import { googleId } from "./google";
// A build signed with a free Apple ID cannot use Sign in with Apple.
const apple =
  process.env.EXPO_PUBLIC_TRIAL !== "1" ||
  process.env.EXPO_PUBLIC_APPLE_SIGNIN === "1";
export const providers = apple || !!googleId;
export default function SignInButtons({
  login,
}: {
  login: (provider: "apple" | "google") => void;
}) {
  return (
    <>
      {apple && (
        <Apple.AppleAuthenticationButton
          buttonType={Apple.AppleAuthenticationButtonType.CONTINUE}
          buttonStyle={Apple.AppleAuthenticationButtonStyle.WHITE}
          cornerRadius={12}
          style={{ height: 50 }}
          onPress={() => login("apple")}
        />
      )}
      {!!googleId && (
        <GoogleSigninButton
          style={{ width: "100%", height: 54 }}
          size={GoogleSigninButton.Size.Wide}
          onPress={() => login("google")}
        />
      )}
    </>
  );
}
