// Small helpers shared by the parts of the page.

export const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The value all of `qs` share, or undefined if they differ. */
export const common = <T,>(qs: number[], f: (q: number) => T): T | undefined => {
  const vals = new Set(qs.map(f));
  return vals.size === 1 ? [...vals][0] : undefined;
};

/** Whether a side-panel tab is showing. */
export const tabOpen = (name: string) => !$("#panel").hidden && !$(`#panel .tab[data-tab="${name}"]`).hidden;

/** Save text, or a data: URL, as a file. */
export const download = (name: string, data: string, type: string) => {
  const a = document.createElement("a");
  a.href = data.startsWith("data:") ? data : URL.createObjectURL(new Blob([data], { type }));
  a.download = name;
  a.click();
  if (!data.startsWith("data:")) setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
