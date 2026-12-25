import React, { useEffect, useRef, useState } from "react";
import {
  Animated,
  Text,
  Pressable,
  View,
  ScrollView,
  TextInput,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Move, still } from "./motion";
import { Arrive, Page, usePlace } from "./scenes";
/** Gives way under the finger and springs back; also when a choice changes. */
function Springy({
  selected,
  children,
  ...props
}: React.ComponentProps<typeof Pressable> & { selected?: boolean }) {
  const [size] = useState(() => new Animated.Value(1));
  const shown = useRef(selected);
  const to = (toValue: number) =>
    !still() &&
    Animated.spring(size, {
      toValue,
      speed: 40,
      bounciness: 14,
      isInteraction: false,
      useNativeDriver: true,
    }).start();
  useEffect(() => {
    if (shown.current === selected) return;
    shown.current = selected;
    if (still()) return;
    size.setValue(0.93);
    to(1);
  }, [selected]);
  return (
    <Animated.View style={{ transform: [{ scale: size }] }}>
      <Pressable {...props} onPressIn={() => to(0.95)} onPressOut={() => to(1)}>
        {children}
      </Pressable>
    </Animated.View>
  );
}
/** The pill moves to the chosen tab. */
function Tabs({
  names,
  chosen,
  choose,
  light,
  inside = false,
}: {
  names: string[];
  chosen: number;
  choose: (index: number) => void;
  light: boolean;
  /** Choices within a page look calmer than the tabs of the app. */
  inside?: boolean;
}) {
  const [place] = useState(() => new Animated.Value(chosen));
  const [width, measure] = useState(0);
  useEffect(() => {
    if (still()) place.setValue(chosen);
    else
      Animated.spring(place, {
        toValue: chosen,
        speed: 16,
        bounciness: 5,
        isInteraction: false,
        useNativeDriver: true,
      }).start();
  }, [chosen]);
  const each = width / names.length;
  return (
    <View
      onLayout={(e) => measure(e.nativeEvent.layout.width)}
      style={{
        flexDirection: "row",
        marginHorizontal: inside ? 0 : 8,
        marginTop: inside ? 0 : 6,
        borderRadius: 17,
        overflow: "hidden",
        backgroundColor: light ? "#E2EAF6" : "#101E40",
      }}
    >
      {width > 0 && (
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 3,
            bottom: 3,
            left: 3,
            width: each - 6,
            borderRadius: 14,
            backgroundColor: inside
              ? light
                ? "#00685D"
                : "#56E2C9"
              : "#FFD128",
            transform: [
              {
                translateX: place.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0, each],
                }),
              },
            ],
          }}
        />
      )}
      {names.map((name, i) => (
        <View key={i} style={{ flex: 1 }}>
          <Springy
            selected={i === chosen}
            accessibilityRole="button"
            accessibilityState={{ selected: i === chosen }}
            accessibilityLabel={name}
            onPress={() => choose(i)}
            style={{
              minHeight: 50,
              justifyContent: "center",
              alignItems: "center",
              paddingHorizontal: 2,
            }}
          >
            {/* With large text the names stay on one line, equally big. */}
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              maxFontSizeMultiplier={1.1}
              style={{
                color:
                  i === chosen
                    ? inside && light
                      ? "white"
                      : "#101B38"
                    : light
                      ? "#101B38"
                      : "#F7FAFF",
                fontSize: 13,
                fontWeight: "700",
              }}
            >
              {name}
            </Text>
          </Springy>
        </View>
      ))}
    </View>
  );
}
function Field({
  placeholder,
  value,
  change,
  light,
  ink,
  mint,
}: {
  placeholder: string;
  value: string;
  change: (s: string) => void;
  light: boolean;
  ink: string;
  mint: string;
}) {
  const [active, activate] = useState(false);
  return (
    <View style={{ gap: 4 }}>
      {/* Stays visible while the field is filled. VoiceOver reads the field's own label. */}
      <Text
        accessibilityElementsHidden
        style={{ color: light ? "#526180" : "#A9B9D6", fontSize: 12 }}
      >
        {placeholder}
      </Text>
      <View>
        {active && (
          <Move
            through
            frames={[{ sx: 1.05, sy: 1.35, opacity: 0 }, { opacity: 0.45 }]}
            ms={360}
            style={{
              position: "absolute",
              top: -4,
              bottom: -4,
              left: -4,
              right: -4,
              borderRadius: 18,
              borderWidth: 4,
              borderColor: mint,
            }}
          />
        )}
        <TextInput
          accessibilityLabel={placeholder}
          autoCapitalize="none"
          autoCorrect={false}
          onFocus={() => activate(true)}
          onBlur={() => activate(false)}
          style={{
            color: ink,
            borderColor: mint,
            borderWidth: 1,
            borderRadius: 14,
            padding: 13,
            minHeight: 48,
            fontSize: 16,
          }}
          value={value}
          onChangeText={change}
        />
      </View>
    </View>
  );
}
/** Coming back to a page shows it where it was left. */
function Paper({
  id,
  depth,
  children,
}: {
  id?: string;
  depth: number;
  children: React.ReactNode;
}) {
  const place = usePlace(id, depth);
  return (
    <Page id={id} depth={depth}>
      <Sheet place={place}>{children}</Sheet>
    </Page>
  );
}
function Sheet({
  place,
  children,
}: {
  place: { y: number };
  children: React.ReactNode;
}) {
  const [y] = useState(place.y);
  const list = useRef<ScrollView>(null);
  const waits = useRef(y > 0);
  return (
    <ScrollView
      ref={list}
      contentOffset={{ x: 0, y }}
      onContentSizeChange={() => {
        // Only now is the page long enough to stand further down.
        if (waits.current) list.current?.scrollTo({ y, animated: false });
        waits.current = false;
      }}
      onScroll={(e) => {
        if (!waits.current) place.y = e.nativeEvent.contentOffset.y;
      }}
      scrollEventThrottle={32}
      automaticallyAdjustKeyboardInsets
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 18, gap: 15, flexGrow: 1 }}
    >
      {children}
    </ScrollView>
  );
}
/** The old background fades away when the appearance changes. */
function Fade({ bg }: { bg: string }) {
  const seen = useRef({ bg, old: bg });
  if (seen.current.bg !== bg) seen.current = { bg, old: seen.current.bg };
  if (seen.current.old === bg) return null;
  return (
    <Move
      key={bg}
      through
      frames={[{}, { opacity: 0 }]}
      ms={420}
      ease="inOut"
      style={{
        position: "absolute",
        top: 0,
        bottom: 0,
        left: 0,
        right: 0,
        backgroundColor: seen.current.old,
      }}
    />
  );
}
export function theme(light = false) {
  const bg = light ? "#F2F6FA" : "#01072a",
    panel = light ? "white" : "#101E40",
    ink = light ? "#101B38" : "#F7FAFF",
    mint = light ? "#00685D" : "#56E2C9",
    gold = "#FFD128";
  // Sizes name a level. All of them are drawn one point smaller.
  const text = (label: string, size = 16, color = ink) => (
    <Text
      selectable
      accessibilityRole={size >= 18 ? "header" : undefined}
      style={{
        color,
        fontSize: size - 1,
        fontWeight: size >= 18 ? "800" : "500",
        lineHeight: (size - 1) * 1.36,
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
  ) => (
    <Springy
      selected={selected}
      accessibilityRole="button"
      accessibilityState={selected === undefined ? undefined : { selected }}
      // Tells apart buttons that repeat in a list, such as "Details".
      accessibilityHint={hint}
      accessibilityLabel={label.replace(/^[✓○‹]\s*|\s*[▾▴]$/g, "")}
      onPress={onPress}
      style={({ pressed }) => ({
        opacity: pressed ? 0.6 : 1,
        minHeight: 46,
        justifyContent: "center",
        alignItems: "center",
        borderRadius: 15,
        backgroundColor: primary ? gold : light ? "#E2EAF6" : "#1A3058",
        paddingVertical: 10,
        paddingHorizontal: 10,
      })}
    >
      <Text
        style={{
          color: primary ? "#101B38" : ink,
          fontSize: 13,
          fontWeight: "700",
          textAlign: "center",
        }}
      >
        {label}
      </Text>
    </Springy>
  );
  const card = (children: React.ReactNode, key?: string | number) => (
    <Arrive key={key}>
      <View
        style={{
          backgroundColor: panel,
          borderRadius: 22,
          padding: 18,
          gap: 12,
        }}
      >
        {children}
      </View>
    </Arrive>
  );
  const field = (
    placeholder: string,
    value: string,
    onChangeText: (s: string) => void,
  ) => (
    <Field
      change={onChangeText}
      {...{ placeholder, value, light, ink, mint }}
    />
  );
  const tabs = (
    names: string[],
    chosen: number,
    choose: (index: number) => void,
  ) => <Tabs {...{ names, chosen, choose, light }} />;
  const segments = (
    names: string[],
    chosen: number,
    choose: (index: number) => void,
  ) => <Tabs inside {...{ names, chosen, choose, light }} />;
  const screen = (
    children: React.ReactNode,
    footer?: React.ReactNode,
    key?: string,
    depth = 0,
  ) => (
    <SafeAreaView style={{ flex: 1, backgroundColor: bg }}>
      <Paper id={key} depth={depth}>
        {children}
      </Paper>
      {footer}
      <Fade bg={bg} />
    </SafeAreaView>
  );
  return { text, button, card, field, tabs, segments, screen, mint, ink };
}
export const localTime = (at: string, en: boolean) =>
  new Date(at).toLocaleString(en ? "en-US" : "tr-TR", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
