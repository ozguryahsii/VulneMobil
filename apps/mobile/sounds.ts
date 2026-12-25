import type { components } from "./generated";
export type Sound = NonNullable<components["schemas"]["Preferences"]["sound"]>;
/** Files in assets/sounds. The server names the chosen one in its pushes. */
export const sounds: [Sound, string, string][] = [
  ["ghost", "Hayalet", "Ghost"],
  ["door", "Kapı", "Door"],
  ["bell", "Çan", "Bell"],
  ["wolf", "Kurt", "Wolf"],
];
