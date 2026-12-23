// Choices kept in local storage for the next visit. Storage can be missing or
// refuse (private mode, a full quota): then a choice lasts for this page only.

/** Every saved setting; stored as graphsim-wasm.<name>. */
export type Setting = "panel" | "nodeStyle" | "zxColors" | "showPhases" | "theme";

const key = (name: Setting) => `graphsim-wasm.${name}`;

/** A saved setting, or null when there is none. */
export function loadSetting(name: Setting): string | null {
  try {
    return localStorage.getItem(key(name));
  } catch {
    return null;
  }
}

/** Save a setting; null forgets it, for a choice that is back at its default. */
export function saveSetting(name: Setting, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key(name));
    else localStorage.setItem(key(name), value);
  } catch {
    // Not kept for the next visit.
  }
}

/** A setting saved as JSON, or null when there is none or it can't be read. */
export function loadJSONSetting(name: Setting): unknown {
  try {
    return JSON.parse(loadSetting(name) ?? "null");
  } catch {
    return null;
  }
}
