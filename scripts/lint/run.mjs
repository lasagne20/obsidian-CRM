#!/usr/bin/env node
// Runs the Obsidian community-review lint (scripts/lint workspace) on the plugin root.
// ESLint 9 + typescript-eslint 8 require Node >= 20.19; the machine default may be
// older, so this runner picks the first candidate that satisfies the version.
// Exit code 0 = no error (warnings allowed); non-zero = at least one error.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const lintDir = dirname(fileURLToPath(import.meta.url));
const root = resolve(lintDir, "..", "..");

const satisfies = (version) => {
    const major = /^v(\d+)/.exec(version);
    if (!major) return false;
    const minor = /^v\d+\.(\d+)/.exec(version);
    const maj = Number(major[1]);
    return maj > 20 || (maj === 20 && Number(minor[1]) >= 19);
};

const candidates = [process.execPath];
if (process.platform === "win32") {
    candidates.push("C:\\Program Files\\nodejs\\node.exe");
}

let nodeBin = null;
for (const candidate of candidates) {
    const probe = spawnSync(candidate, ["--version"], { encoding: "utf8" });
    if (probe.status === 0 && satisfies(probe.stdout.trim())) {
        nodeBin = candidate;
        break;
    }
}

if (!nodeBin) {
    console.error("lint: no Node >= 20.19 found (required by the ESLint 9 toolchain in scripts/lint).");
    process.exit(1);
}

const eslintBin = join(lintDir, "node_modules", "eslint", "bin", "eslint.js");
if (!existsSync(eslintBin)) {
    console.error("lint: scripts/lint/node_modules missing — run npm install in scripts/lint first.");
    process.exit(1);
}

const result = spawnSync(
    nodeBin,
    [eslintBin, ".", "--config", join(lintDir, "eslint.config.mjs")],
    { cwd: root, stdio: "inherit" }
);
process.exit(result.status ?? 1);
