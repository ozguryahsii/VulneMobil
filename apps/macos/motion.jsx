import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
// The Mac side of apps/mobile/motion.tsx: the same parts on the Web Animations API.
const easings = {
  out: "cubic-bezier(0.2, 0.8, 0.2, 1)",
  back: "cubic-bezier(0.34, 1.56, 0.64, 1)",
  inOut: "cubic-bezier(0.37, 0, 0.63, 1)",
  linear: "linear",
};
export const still = () =>
  matchMedia("(prefers-reduced-motion: reduce)").matches;
const box = { display: "flex", flexDirection: "column", position: "relative" };
export function Box({ style, through, children }) {
  return (
    <div
      style={{ ...box, ...style, pointerEvents: through ? "none" : undefined }}
    >
      {children}
    </div>
  );
}
export function Overlay({ children }) {
  return (
    <div
      aria-hidden="true"
      style={{
        ...box,
        position: "fixed",
        inset: 0,
        zIndex: 9,
        pointerEvents: "none",
      }}
    >
      {children}
    </div>
  );
}
const pose = ({
  x = 0,
  y = 0,
  sx = 1,
  sy = 1,
  rotate = 0,
  opacity = 1,
} = {}) => ({
  opacity,
  transform: `translate(${x}px, ${y}px) rotate(${rotate}deg) scale(${sx}, ${sy})`,
});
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
}) {
  const node = useRef(null);
  useLayoutEffect(() => {
    if (still()) return;
    const play = node.current.animate(frames.map(pose), {
      duration: ms,
      delay,
      iterations: times,
      easing: easings[ease],
      fill: "backwards",
    });
    return () => play.cancel();
  }, [run]);
  const rest = pose(frames.at(-1));
  return (
    <div
      ref={node}
      style={{
        ...box,
        ...style,
        opacity: rest.opacity,
        // No transform at rest keeps text sharp.
        transform:
          rest.transform === pose().transform ? "none" : rest.transform,
        pointerEvents: through ? "none" : undefined,
      }}
    >
      {children}
    </div>
  );
}
export function Pic({ name }) {
  return (
    <img
      src={"motion-" + name + ".png"}
      alt=""
      draggable={false}
      style={{ width: "100%", height: "100%", objectFit: "contain" }}
    />
  );
}
export function Tap({ onTap, style, children }) {
  return (
    <div style={{ ...box, ...style }} onClick={onTap}>
      {children}
    </div>
  );
}
export function Measure({ style, children }) {
  const node = useRef(null);
  const [width, measure] = useState(0);
  useLayoutEffect(() => {
    const watch = new ResizeObserver(() => measure(node.current.offsetWidth));
    measure(node.current.offsetWidth);
    watch.observe(node.current);
    return () => watch.disconnect();
  }, []);
  return (
    <div ref={node} aria-hidden="true" style={{ ...box, ...style }}>
      {width > 0 && children(width)}
    </div>
  );
}
export function useCount(value, ms = 700) {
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
