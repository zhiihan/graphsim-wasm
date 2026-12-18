import graphsim from "../wasm/graphsim-version.json";

declare const __BUILD_INFO__: {
  version: string;
  commit: string;
  commitDate: string;
  dirty: boolean;
  buildDate: string;
};

export const APP_REPO = "https://github.com/zhiihan/graphsim-wasm";
export const GRAPHSIM_REPO = "https://github.com/zhiihan/GraphSim";
export const GRAPHSIM_DOCS = "https://graphsim.readthedocs.io/en/latest/";

export interface VersionRow {
  label: string;
  value: string;
  /** Link for the value, if any. */
  href?: string;
  /** Value for the copied text when it differs (full commit hashes). */
  copy?: string;
}

const short = (sha: string) => sha.slice(0, 7);

/** The rows of Help > Version: this app's build, then the GraphSim it runs. */
export function versionRows(userAgent = ""): VersionRow[] {
  const app = __BUILD_INFO__;
  const rows: VersionRow[] = [{ label: "GraphSim-Web", value: app.version }];
  rows.push(
    app.commit
      ? {
          label: "Commit",
          value: short(app.commit) + (app.dirty ? " (with local changes)" : ""),
          href: `${APP_REPO}/commit/${app.commit}`,
          copy: app.commit + (app.dirty ? " (with local changes)" : ""),
        }
      : { label: "Commit", value: "unknown" },
  );
  if (app.commitDate) rows.push({ label: "Commit date", value: app.commitDate });
  rows.push({ label: "Built", value: app.buildDate });
  rows.push({ label: `GraphSim (${graphsim.package})`, value: graphsim.version, href: `${GRAPHSIM_REPO}/tree/${graphsim.commit}` });
  rows.push({
    label: "GraphSim commit",
    value: short(graphsim.commit),
    href: `${GRAPHSIM_REPO}/commit/${graphsim.commit}`,
    copy: graphsim.commit,
  });
  rows.push({ label: "GraphSim commit date", value: graphsim.commitDate });
  rows.push({ label: "GraphSim docs", value: "graphsim.readthedocs.io", href: GRAPHSIM_DOCS, copy: GRAPHSIM_DOCS });
  rows.push({ label: "Emscripten", value: graphsim.emscripten });
  if (userAgent) rows.push({ label: "Browser", value: userAgent });
  return rows;
}

/** Plain-text form for bug reports, with full commit hashes. */
export function versionText(userAgent = ""): string {
  return versionRows(userAgent)
    .map((r) => `${r.label}: ${r.copy ?? r.value}`)
    .join("\n");
}
