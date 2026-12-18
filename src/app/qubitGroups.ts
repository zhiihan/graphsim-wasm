// Named groups of qubits, drawn as a box around their members. A qubit is in
// at most one group, and a group exists only while it has members. Pure data,
// no DOM, so it can be tested.

import { isHex } from "./palette";

export interface QubitGroup {
  /** Stable id: qubits refer to it, so renaming a group keeps its members. */
  id: string;
  name: string;
  /** Colour of the box drawn around the members. */
  color: string;
}

export const MAX_GROUP_NAME = 24;

/** Box colours, used in turn by new groups. */
export const GROUP_COLORS = ["#2563eb", "#16a34a", "#d97706", "#9333ea", "#dc2626", "#0891b2"];

export function cloneGroups(groups: QubitGroup[]): QubitGroup[] {
  return groups.map((g) => ({ ...g }));
}

/** An id not used by any of `groups`. */
export function newGroupId(groups: QubitGroup[]): string {
  const used = new Set(groups.map((g) => g.id));
  let n = groups.length + 1;
  while (used.has(`g${n}`)) n++;
  return `g${n}`;
}

/** "Group 1", "Group 2", …: the first such name not taken. With `base`, "base", "base 2", … (a taken "Group n" gets the next free default name). */
export function newGroupName(groups: QubitGroup[], base?: string): string {
  const taken = new Set(groups.map((g) => g.name));
  if (base) {
    const b = cleanGroupName(base) || "Group";
    if (!taken.has(b)) return b;
    // A default name that is taken becomes the next default name, not "Group 1 2".
    if (/^Group \d+$/.test(b)) return newGroupName(groups);
    for (let n = 2; ; n++) if (!taken.has(`${b} ${n}`)) return `${b} ${n}`;
  }
  for (let n = 1; ; n++) if (!taken.has(`Group ${n}`)) return `Group ${n}`;
}

/** The box colour used least among `groups`, earliest first. */
export function nextGroupColor(groups: QubitGroup[]): string {
  const uses = GROUP_COLORS.map((c) => groups.filter((g) => g.color === c).length);
  return GROUP_COLORS[uses.indexOf(Math.min(...uses))];
}

/** A group name typed by the user: trimmed and cut to MAX_GROUP_NAME characters. */
export function cleanGroupName(text: string): string {
  return [...text.trim()].slice(0, MAX_GROUP_NAME).join("");
}

/**
 * Read group definitions from untrusted JSON. Entries without a usable id
 * or name are dropped, and so are repeated ids. A missing or bad colour gets
 * one from GROUP_COLORS. Returns null when `data` is not a list.
 */
export function parseGroups(data: unknown): QubitGroup[] | null {
  if (!Array.isArray(data)) return null;
  const out: QubitGroup[] = [];
  for (const d of data) {
    if (!d || typeof d !== "object") continue;
    const { id, name, color } = d as Record<string, unknown>;
    if (typeof id !== "string" || !id || id.length > 64 || out.some((g) => g.id === id)) continue;
    const clean = typeof name === "string" ? cleanGroupName(name) : "";
    if (!clean) continue;
    out.push({ id, name: clean, color: isHex(color) ? color.toLowerCase() : nextGroupColor(out) });
  }
  return out;
}
