import { receive } from "../link";
/** Called with every address that opens the app, also the one that starts it. */
export function redirectSystemPath({ path }: { path: string }) {
  try {
    receive(path);
  } catch {}
  // The app has one route. The link opens over it, so nothing on it is lost.
  return "/";
}
