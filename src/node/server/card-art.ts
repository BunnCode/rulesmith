import { readdirSync, readFileSync, statSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { join } from "node:path";
import { HttpError } from "./http.js";

/**
 * Pictures of a battle game's cards: optional files in `art/` of its folder, named after the card
 * ("Ash Guard" → `ash-guard.jpg`, see `artKey`). The rules know nothing of them.
 */

const TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
const PICTURE = /^([\w-]+)\.(jpe?g|png|webp)$/i;

/** What may lie in `art/`: pictures, and notes on where they come from. */
export const isArtFile = (file: string): boolean => PICTURE.test(file) || /^[\w-]+\.txt$/i.test(file);

/** Picture name → address. The address changes with the file, so that a browser may keep it. */
export function listArt(folder: string, url: string): Record<string, string> {
  const dir = join(folder, "art");
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return {};
  return Object.fromEntries(readdirSync(dir).flatMap((file) => {
    const name = PICTURE.exec(file)?.[1].toLowerCase();
    return name ? [[name, `${url}/${encodeURIComponent(file)}?v=${Math.round(statSync(join(dir, file)).mtimeMs)}`]] : [];
  }));
}

export function sendArt(res: ServerResponse, folder: string, file: string): void {
  const type = PICTURE.exec(file)?.[2].toLowerCase(), path = join(folder, "art", file);
  if (!type || !statSync(path, { throwIfNoEntry: false })?.isFile()) throw new HttpError(404, `no picture "${file}"`);
  res.writeHead(200, { "content-type": TYPES[type], "cache-control": "private, max-age=31536000", "x-content-type-options": "nosniff" });
  res.end(readFileSync(path));
}
