// Holds a link from another app until the person can see it: through a cold start, the
// sign-in screen and the sign-in itself. Only in memory, so nothing about it is stored.
import { useSyncExternalStore } from "react";
import type { components } from "./generated";
import { isIncele, parseIncele } from "./incele";
type Product = components["schemas"]["Product"];
export type Waiting = {
  id: number;
  link: ReturnType<typeof parseIncele>;
  /** Chosen by the person, or the only match. Kept through a sign-in. */
  product?: Product;
};
let waiting: Waiting | undefined;
let count = 0;
const listeners = new Set<() => void>();
function put(next?: Waiting) {
  waiting = next;
  listeners.forEach((tell) => tell());
}
/** False for any other address, which then opens the app as before. */
export function receive(url: string) {
  if (!isIncele(url)) return false;
  put({ id: ++count, link: parseIncele(url) });
  return true;
}
export const choose = (id: number, product?: Product) => {
  if (waiting?.id === id) put({ ...waiting, product });
};
export const dismiss = () => {
  if (waiting) put();
};
export const useLink = () =>
  useSyncExternalStore(
    (tell) => {
      listeners.add(tell);
      return () => void listeners.delete(tell);
    },
    () => waiting,
  );
