import React from "react";
export const Alert = {
  alert(title, message = "", buttons = []) {
    if (buttons.length) {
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
export function theme(light = false) {
  const mint = light ? "#006c62" : "#53dfcc",
    ink = light ? "#132342" : "#f5f7fe";
  return {
    mint,
    ink,
    text: (label, size = 16, color = ink) => (
      <div
        className={size >= 18 ? "heading" : "copy"}
        style={{ fontSize: size >= 25 ? size : size - 1, color }}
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
    card: (children, key) => <article key={key}>{children}</article>,
    screen: (children, footer, key) => (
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
        <main key={key}>
          <div className="column">{children}</div>
        </main>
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
