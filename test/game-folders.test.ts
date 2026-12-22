import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { saveFolder } from "../src/node/server/game-folders.js";
import { readFolder } from "../src/node/rulesets.js";

/** Folders whose names end like this can't be made, or can't be removed. */
const fails = vi.hoisted(() => ({ make: "-", remove: "-" }));
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  const refuse = (path: unknown, ending: string) => { if (String(path).endsWith(ending)) throw Object.assign(new Error("raw error"), { code: "EPERM" }); };
  return {
    ...fs,
    mkdirSync: (path: string, o?: object) => { refuse(path, fails.make); return fs.mkdirSync(path, o); },
    rmdirSync: (path: string) => { refuse(path, fails.remove); fs.rmdirSync(path); },
  };
});

const files = readFolder("rulesets/battle/ember-arena");
let root = "";
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "folders-")); });
afterEach(() => { fails.make = fails.remove = "-"; rmSync(root, { recursive: true, force: true }); });

it("removes the folders it made when one inside them can't be made", () => {
  fails.make = "fresh";
  expect(() => saveFolder(root, "fresh", { files, base: null })).toThrow(/could not be saved \(EPERM at .*nothing was changed/);
  expect(existsSync(join(root, "rulesets"))).toBe(false);
});

it("still says plainly what happened when a folder can't be removed again", () => {
  fails.make = "decks";
  fails.remove = "cards";
  expect(() => saveFolder(root, "fresh", { files, base: null })).toThrow(/could not be saved \(EPERM at .*nothing was changed/);
});
