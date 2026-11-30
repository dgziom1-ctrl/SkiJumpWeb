// SPDX-License-Identifier: GPL-3.0-or-later
// The whole production build: the game (dist/), the engine the server scores jumps with
// (telemark-engine/) and the source code the licence has us offer next to the game.
//
// Installs the dependencies first when they are missing, so a host needs only `npm run build`.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PNPM = "pnpm@12.14.0";
const shell = process.platform === "win32";

const run = (command, args) =>
  execFileSync(command, args, { cwd: ROOT, stdio: "inherit", shell, env: { ...process.env, CI: "true" } });
const node = (file, ...args) =>
  execFileSync(process.execPath, [join(ROOT, file), ...args], { cwd: ROOT, stdio: "inherit" });

if (existsSync(join(ROOT, "node_modules", "vite")) !== true)
  run("npx", ["--yes", PNPM, "install", "--frozen-lockfile", "--prod=false"]);

const commit =
  process.env["RENDER_GIT_COMMIT"] ??
  process.env["GITHUB_SHA"] ??
  execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();

node("node_modules/typescript/bin/tsc", "--noEmit");
node("node_modules/vite/bin/vite.js", "build");
node("scripts/write-release.mjs", "--source-sha", commit);
node("node_modules/vite/bin/vite.js", "build", "--ssr", "src/online-engine.ts", "--outDir", "telemark-engine");

// Added after the release step: these files are not part of what the game keeps offline.
execFileSync(
  "git",
  ["archive", "--format=tar.gz", "--output=dist/telemark-source.tar.gz", commit, "--", ".", ":(exclude)media"],
  { cwd: ROOT },
);
copyFileSync(join(ROOT, "LICENSE"), join(ROOT, "dist", "GPL-3.0.txt"));
writeFileSync(
  join(ROOT, "dist", "source.html"),
  '<!doctype html><html lang="pl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    "<title>Telemark — kod źródłowy</title><h1>Telemark — kod źródłowy</h1>" +
    "<p>Copyright © 2026 Maciej Budzyński i autorzy zmian. GPL-3.0-or-later. Niezależny projekt inspirowany " +
    "Deluxe Ski Jump 2, bez powiązania z Mediamond. Fizyka i sterowanie nie zostały zmienione; dodano polskie " +
    "menu, nazwy skoczni i multiplayer. Licencja nie obejmuje nagrań, filmu ani grafik transmisji.</p>" +
    '<p><a href="/telemark-source.tar.gz">Pobierz kod źródłowy tej wersji</a> · <a href="/GPL-3.0.txt">GPL 3.0</a>' +
    ' · <a href="/licenses/silkscreen-ofl.txt">Licencja fontu</a></p>' +
    '<p>Projekt bazowy: <a href="https://github.com/visvaya/telemark">visvaya/telemark</a></p>' +
    '<p><a href="/">Wróć do gry</a></p>',
);
console.log(`Build ready: ${commit}`);
