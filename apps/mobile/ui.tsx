import React from "react";
import { Text, Pressable, View, ScrollView, TextInput } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
export function theme(light = false) {
  const bg = light ? "#F2F6FA" : "#01072a",
    panel = light ? "white" : "#101E40",
    ink = light ? "#101B38" : "#F7FAFF",
    mint = light ? "#00685D" : "#56E2C9",
    gold = "#FFD128";
  const text = (label: string, size = 16, color = ink) => (
    <Text
      selectable
      accessibilityRole={size >= 18 ? "header" : undefined}
      style={{
        color,
        fontSize: size,
        fontWeight: size >= 18 ? "800" : "500",
        lineHeight: size * 1.36,
      }}
    >
      {label}
    </Text>
  );
  // VoiceOver says whether a choice is on instead of reading its mark aloud.
  const button = (
    label: string,
    onPress: () => void,
    primary = false,
    selected: boolean | undefined = /^[✓○]/.test(label)
      ? label.startsWith("✓")
      : undefined,
    hint?: string,
    // Five tabs share one row: with large text their names stay on one line, equally big.
    tab = false,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityState={selected === undefined ? undefined : { selected }}
      // Tells apart buttons that repeat in a list, such as "Details".
      accessibilityHint={hint}
      accessibilityLabel={label.replace(/^[✓○‹]\s*/, "")}
      onPress={onPress}
      style={({ pressed }) => ({
        opacity: pressed ? 0.6 : 1,
        minHeight: 46,
        justifyContent: "center",
        alignItems: "center",
        borderRadius: 15,
        backgroundColor: primary ? gold : light ? "#E2EAF6" : "#1A3058",
        paddingVertical: 10,
        paddingHorizontal: tab ? 2 : 10,
      })}
    >
      <Text
        numberOfLines={tab ? 1 : undefined}
        adjustsFontSizeToFit={tab}
        maxFontSizeMultiplier={tab ? 1.1 : undefined}
        style={{
          color: primary ? "#101B38" : ink,
          fontWeight: "700",
          textAlign: "center",
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
  const card = (children: React.ReactNode, key?: string | number) => (
    <View
      key={key}
      style={{ backgroundColor: panel, borderRadius: 22, padding: 18, gap: 12 }}
    >
      {children}
    </View>
  );
  const field = (
    placeholder: string,
    value: string,
    onChangeText: (s: string) => void,
  ) => (
    <View style={{ gap: 4 }}>
      {/* Stays visible while the field is filled. VoiceOver reads the field's own label. */}
      <Text
        accessibilityElementsHidden
        style={{ color: light ? "#526180" : "#A9B9D6", fontSize: 13 }}
      >
        {placeholder}
      </Text>
      <TextInput
        accessibilityLabel={placeholder}
        autoCapitalize="none"
        autoCorrect={false}
        style={{
          color: ink,
          borderColor: mint,
          borderWidth: 1,
          borderRadius: 14,
          padding: 13,
          minHeight: 48,
          fontSize: 17,
        }}
        {...{ value, onChangeText }}
      />
    </View>
  );
  const screen = (
    children: React.ReactNode,
    footer?: React.ReactNode,
    key?: string,
  ) => (
    <SafeAreaView style={{ flex: 1, backgroundColor: bg }}>
      <ScrollView
        key={key}
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 18, gap: 15, flexGrow: 1 }}
      >
        {children}
      </ScrollView>
      {footer}
    </SafeAreaView>
  );
  return { text, button, card, field, screen, mint, ink };
}
export const localTime = (at: string, en: boolean) =>
  new Date(at).toLocaleString(en ? "en-US" : "tr-TR", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
