import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Image,
  Pressable,
  View,
  type ImageSourcePropType,
  type ViewStyle,
} from "react-native";

/**
 * The few moving parts every animation is made of. The Mac app replaces this file
 * with apps/macos/motion.jsx, so both apps play the same scenes from scenes.tsx.
 */
export type Frame = {
  x?: number;
  y?: number;
  sx?: number;
  sy?: number;
  rotate?: number;
  opacity?: number;
};
export type Timing = {
  /** Evenly spaced. The last one is how it stays, also with Reduce Motion. */
  frames: Frame[];
  ms?: number;
  delay?: number;
  /** A repeated movement must begin and end in the same pose. */
  times?: number;
  ease?: "out" | "back" | "inOut" | "linear";
};
const easings = {
  out: Easing.bezier(0.2, 0.8, 0.2, 1),
  back: Easing.bezier(0.34, 1.56, 0.64, 1),
  inOut: Easing.inOut(Easing.sin),
  linear: Easing.linear,
};

let reduced = false;
AccessibilityInfo.isReduceMotionEnabled?.()
  ?.then((on) => (reduced = on))
  .catch(() => {});
AccessibilityInfo.addEventListener?.("reduceMotionChanged", (on) => {
  reduced = on;
});
export const still = () => reduced;

export function Box({
  style,
  through,
  children,
}: {
  style?: ViewStyle;
  /** Lets touches pass to what lies under it. */
  through?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <View pointerEvents={through ? "none" : "auto"} style={style}>
      {children}
    </View>
  );
}

/** Lies over the whole screen without catching touches. */
export function Overlay({ children }: { children: React.ReactNode }) {
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }}
    >
      {children}
    </View>
  );
}

export function Move({
  frames,
  ms = 320,
  delay = 0,
  times = 1,
  ease = "out",
  run = 0,
  style,
  through,
  children,
}: Timing & {
  /** A new value plays it again. */
  run?: unknown;
  style?: ViewStyle;
  /** Lets touches pass to what is below. */
  through?: boolean;
  children?: React.ReactNode;
}) {
  const [clock] = useState(() => new Animated.Value(still() ? 1 : 0));
  useLayoutEffect(() => {
    if (still()) return clock.setValue(1);
    clock.setValue(0);
    const once = Animated.timing(clock, {
      toValue: 1,
      duration: ms,
      easing: easings[ease],
      isInteraction: false,
      useNativeDriver: true,
    });
    const play = Animated.sequence([
      Animated.delay(delay),
      times > 1 ? Animated.loop(once, { iterations: times }) : once,
    ]);
    play.start();
    return () => play.stop();
  }, [run]);
  const at = (key: keyof Frame, rest: number) =>
    clock.interpolate({
      inputRange: frames.map((_, i) => i / (frames.length - 1)),
      outputRange: frames.map((f) => f[key] ?? rest),
    });
  return (
    <Animated.View
      pointerEvents={through ? "none" : "auto"}
      style={[
        style,
        {
          opacity: at("opacity", 1),
          transform: [
            { translateX: at("x", 0) },
            { translateY: at("y", 0) },
            {
              rotate: clock.interpolate({
                inputRange: frames.map((_, i) => i / (frames.length - 1)),
                outputRange: frames.map((f) => (f.rotate ?? 0) + "deg"),
              }),
            },
            { scaleX: at("sx", 1) },
            { scaleY: at("sy", 1) },
          ],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

const pictures = {
  laptop: require("../../assets/motion/laptop.png"),
  happy: require("../../assets/motion/happy.png"),
  arm: require("../../assets/motion/arm.png"),
  "leg-left": require("../../assets/motion/leg-left.png"),
  "leg-right": require("../../assets/motion/leg-right.png"),
  cpu: require("../../assets/motion/cpu.png"),
  ram: require("../../assets/motion/ram.png"),
  hdd: require("../../assets/motion/hdd.png"),
  virus: require("../../assets/motion/virus.png"),
  virus2: require("../../assets/motion/virus2.png"),
  hacker: require("../../assets/motion/hacker.png"),
  puff: require("../../assets/motion/puff.png"),
  floor: require("../../assets/motion/floor.png"),
} satisfies Record<string, ImageSourcePropType>;
export type Picture = keyof typeof pictures;
/** Decoration only: the text beside it says the same for VoiceOver. */
export function Pic({ name }: { name: Picture }) {
  return (
    <Image
      source={pictures[name]}
      accessible={false}
      resizeMode="contain"
      fadeDuration={0}
      style={{ width: "100%", height: "100%" }}
    />
  );
}

export function Tap({
  onTap,
  style,
  children,
}: {
  onTap: () => void;
  style?: ViewStyle;
  children: React.ReactNode;
}) {
  return (
    <Pressable accessible={false} onPress={onTap} style={style}>
      {children}
    </Pressable>
  );
}

/** Gives a scene its width in points. */
export function Measure({
  style,
  children,
}: {
  style?: ViewStyle;
  children: (width: number) => React.ReactNode;
}) {
  const [width, measure] = useState(0);
  return (
    <View
      accessibilityElementsHidden
      style={style}
      onLayout={(e) => measure(e.nativeEvent.layout.width)}
    >
      {width > 0 && children(width)}
    </View>
  );
}

/** A number that runs from its last value to the new one. */
export function useCount(value: number, ms = 700) {
  const [shown, show] = useState(still() ? value : 0);
  const last = useRef(shown);
  useEffect(() => {
    const from = last.current;
    if (still() || from === value) {
      last.current = value;
      return show(value);
    }
    let frame = 0;
    const start = Date.now();
    const tick = () => {
      const part = Math.min(1, (Date.now() - start) / ms);
      last.current = Math.round(from + (value - from) * (1 - (1 - part) ** 3));
      show(last.current);
      if (part < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return shown;
}
