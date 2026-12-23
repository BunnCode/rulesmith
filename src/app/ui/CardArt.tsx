import { createContext, useContext, type ReactNode } from "react";
import { libraryApi } from "../lib/api.js";
import { artKey } from "../lib/art-key.js";
import { useLoad } from "./common.js";

/** Pictures of a game's cards by `artKey`. They are optional: a card without one is drawn without. */
const Pictures = createContext<Record<string, string>>({});

/** Boards inside show the pictures in this ruleset's `art/` folder. */
export function CardArt({ family, ruleset, children }: { family: string; ruleset: string; children: ReactNode }) {
  const [pictures] = useLoad(async () => (family === "battle" && ruleset ? libraryApi.art(family, ruleset).catch(() => ({})) : {}), [family, ruleset]);
  return <Pictures.Provider value={pictures ?? {}}>{children}</Pictures.Provider>;
}

export function useCardArt(card: string): string | undefined {
  const pictures = useContext(Pictures), key = artKey(card);
  return Object.hasOwn(pictures, key) ? pictures[key] : undefined;
}
