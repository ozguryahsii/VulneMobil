import React, { useLayoutEffect, useRef, useState } from "react";
import { Arrive, Page, usePlace } from "../mobile/scenes";
export const Alert = {
  alert(title, message = "", buttons = []) {
    // One button only confirms that the message was read.
    if (buttons.length === 1) {
      window.alert([title, message].filter(Boolean).join("\n"));
      buttons[0].onPress?.();
    } else if (buttons.length) {
      if (window.confirm(title + "\n" + message)) buttons.at(-1).onPress?.();
    } else window.alert([title, message].filter(Boolean).join("\n"));
  },
};
export const Linking = {
  openURL: (url) => window.vm?.open(url),
  openSettings: () =>
    Alert.alert("VulneMobil", "Sistem Ayarları → Bildirimler → VulneMobil"),
};
export function Text({ children }) {
  return <span>{children}</span>;
}
export function View({ children, style, pointerEvents }) {
  return (
    <div inert={pointerEvents === "none"} className="stack" style={style}>
      {children}
    </div>
  );
}
export function Pressable({ children, onPress, accessibilityState }) {
  return (
    <button
      aria-current={accessibilityState?.selected ? "page" : undefined}
      onClick={onPress}
    >
      {children}
    </button>
  );
}
/** A new page starts at its top, and coming back shows it where it was left. */
function Main({ id, depth, children }) {
  const node = useRef(null);
  const place = usePlace(id, depth);
  useLayoutEffect(() => {
    node.current.scrollTo(0, place.y);
  }, [id]);
  return (
    <main ref={node} onScroll={(e) => (place.y = e.currentTarget.scrollTop)}>
      {children}
    </main>
  );
}
/** The marker slides to the chosen page. */
function Tabs({ names, chosen, choose }) {
  const list = useRef(null);
  const [spot, place] = useState(null);
  useLayoutEffect(() => {
    const b = list.current.children[chosen];
    place({ top: b.offsetTop, height: b.offsetHeight });
  }, [chosen, names.join()]);
  return (
    <div className="tabs">
      <div ref={list}>
        {names.map((name, i) => (
          <button
            key={i}
            aria-current={i === chosen ? "page" : undefined}
            onClick={() => choose(i)}
          >
            {name}
          </button>
        ))}
      </div>
      {spot && <span className="marker" aria-hidden="true" style={spot} />}
    </div>
  );
}
export function theme(light = false) {
  const mint = light ? "#006c62" : "#53dfcc",
    ink = light ? "#132342" : "#f5f7fe";
  return {
    mint,
    ink,
    text: (label, size = 16, color = ink) => (
      <div
        className={size >= 18 ? "heading" : "copy"}
        style={{ fontSize: size >= 25 ? size - 1 : size - 2, color }}
      >
        {label}
      </div>
    ),
    button: (label, onClick, primary = false) => (
      <button className={primary ? "primary" : ""} onClick={onClick}>
        {label}
      </button>
    ),
    field: (placeholder, value, change) => (
      <div className="field">
        {/* Stays visible while the field is filled, like on the iPhone. */}
        <span aria-hidden="true">{placeholder}</span>
        <input
          aria-label={placeholder}
          value={value}
          onChange={(e) => change(e.target.value)}
        />
      </div>
    ),
    card: (children, key) => (
      <Arrive key={key}>
        <article>{children}</article>
      </Arrive>
    ),
    tabs: (names, chosen, choose) => <Tabs {...{ names, chosen, choose }} />,
    segments: (names, chosen, choose) => (
      <div className="segments">
        {names.map((name, i) => (
          <button key={i} aria-pressed={i === chosen} onClick={() => choose(i)}>
            {name}
          </button>
        ))}
      </div>
    ),
    screen: (children, footer, key, depth = 0) => (
      <div className={"workspace" + (light ? " light" : "")}>
        <aside>
          <div className="brand">
            <img src="icon.png" alt="" />
            VulneMobil
          </div>
          <nav>{footer}</nav>
          <small>
            {__DEV__
              ? "DEMO  ·  LOCAL"
              : process.env.EXPO_PUBLIC_TRIAL === "1"
                ? "DENEME  ·  BU MAC"
                : "API  ·  HTTPS"}
          </small>
        </aside>
        <Main id={key} depth={depth}>
          <Page id={key} depth={depth}>
            <div className="column">{children}</div>
          </Page>
        </Main>
      </div>
    ),
  };
}
export const localTime = (at, en) =>
  new Date(at).toLocaleString(en ? "en-US" : "tr-TR", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
