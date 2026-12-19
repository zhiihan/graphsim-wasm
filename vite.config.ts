import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

/** Output of a git command, or "" when git or the repository is unavailable. */
const git = (...args: string[]) => {
  try {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
};

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

// Shown under Help > Version. The GraphSim details come from src/wasm/graphsim-version.json.
const buildInfo = {
  version: pkg.version,
  commit: git("rev-parse", "HEAD") || process.env.GITHUB_SHA || "",
  commitDate: git("log", "-1", "--format=%ci"),
  // Uncommitted changes to tracked files (a local build, not one from CI).
  dirty: git("status", "--porcelain", "--untracked-files=no") !== "",
  buildDate: new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC",
};

// Relative base so the build works from any static host path (e.g. GitHub Pages).
export default defineConfig({
  base: "./",
  build: { target: "es2022" },
  // The simulator runs in a module worker (src/app/session.worker.ts).
  worker: { format: "es" },
  define: { __BUILD_INFO__: JSON.stringify(buildInfo) },
});
