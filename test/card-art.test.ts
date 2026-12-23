import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { artKey } from "../src/app/lib/art-key.js";
import { startAppServer, type AppServer } from "../src/node/server/app-server.js";

let app: AppServer, root: string;
const game = () => join(root, "rulesets/battle/mine");
const get = (path: string) => fetch(`${app.url}/api/rulesets/battle/${path}`);

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "card-art-"));
  mkdirSync(join(game(), "art"), { recursive: true });
  writeFileSync(join(game(), "rules.json"), "{}");
  for (const f of ["ash-guard.jpg", "Spark.PNG", "notes.html", "credits.txt"]) writeFileSync(join(game(), "art", f), f);
  app = await startAppServer({ port: 0, root, ui: false });
});
afterAll(async () => { await app.close(); rmSync(root, { recursive: true, force: true }); });

it("finds a card's picture by the card's name, whatever stands around it on the board", () => {
  expect(["Ash Guard", "P2 Ash Guard", "Ash Guard #2", "Wren's Élan", "End, the (Last)"].map(artKey))
    .toEqual(["ash-guard", "ash-guard", "ash-guard", "wrens-elan", "end-the-last"]);
});

it("lists a game's pictures, and nothing else that lies beside them", async () => {
  const list = await (await get("mine/art")).json() as Record<string, string>;
  expect(Object.keys(list).sort()).toEqual(["ash-guard", "spark"]);
  const picture = await fetch(app.url + list["ash-guard"]);
  expect([picture.status, picture.headers.get("content-type"), await picture.text()]).toEqual([200, "image/jpeg", "ash-guard.jpg"]);
  expect((await fetch(app.url + list.spark)).headers.get("content-type")).toBe("image/png");
});

it("gives no other file away", async () => {
  for (const file of ["notes.html", "credits.txt", "missing.jpg", "..%2Frules.json", "..%5Crules.json"]) expect((await get(`mine/art/${file}`)).status, file).toBe(404);
});

it("is content with a game that has no pictures", async () => {
  expect(await (await get("ember-arena/art")).json()).toEqual({});
  expect((await get("nowhere/art")).status).toBe(404);
});

it("deletes the pictures with their game, but not over a file that isn't the game's", async () => {
  const remove = () => fetch(`${app.url}/api/rulesets/battle/mine`, { method: "DELETE" });
  expect((await remove()).status).toBe(409);
  rmSync(join(game(), "art", "notes.html"));
  expect((await remove()).status).toBe(200);
  expect((await get("mine/art")).status).toBe(404);
});
