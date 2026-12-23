// Keeps the address bar's #graph= link in step with the drawing, and opens
// such links (the format is in shareLink.ts).

import type { Page } from "./page";
import type { Result } from "./sessionData";
import { SHARE_KEY, decodeShareData, encodeShareHash } from "./shareLink";
import { $ } from "./util";

export interface ShareSync {
  /** The drawing changed: update the address bar shortly. */
  schedule(): void;
  /** Copy a link that rebuilds the graph. */
  copyLink(): Promise<void>;
  /** Load the page's own link, if it has one, then start following the drawing. */
  start(): Promise<void>;
}

export function setupShareSync({ session, view, show, refresh, copyText }: Page): ShareSync {
  // Keep the address bar's #graph= link in step with the drawing, so the
  // page's own URL rebuilds it. Updated shortly after each change; replacing
  // the hash this way adds no history entry and fires no hashchange.
  let shareReady = false;
  let shareTimer: ReturnType<typeof setTimeout> | undefined;
  let shareSeq = 0;
  const updateShareLink = async () => {
    const seq = ++shareSeq;
    const empty = session.state.numNodes === 0;
    const hash = empty ? "" : await encodeShareHash(session);
    if (seq !== shareSeq) return; // A newer update is on its way.
    const url = new URL(location.href);
    url.hash = hash;
    const next = hash ? url.toString() : url.toString().replace(/#$/, "");
    if (next !== location.href) history.replaceState(history.state, "", next);
  };
  function scheduleShareLink() {
    if (!shareReady) return;
    clearTimeout(shareTimer);
    // Encoding a large graph takes a while, so wait for a pause in the editing.
    const large = session.state.numNodes + session.state.edges().length > 5000;
    shareTimer = setTimeout(() => void updateShareLink(), large ? 2000 : 250);
  }
  view.onPositionsChange = scheduleShareLink;

  const copyShareLink = async () => {
    const url = new URL(location.href);
    url.hash = await encodeShareHash(session);
    void copyText(url.toString(), "a link that rebuilds this graph");
  };
  $("#copy-link").addEventListener("click", () => void copyShareLink());

  // Share links: #graph=<compressed drawing> (see shareLink.ts). Also handled
  // when the hash changes on an open page.
  const loadSharedLink = async () => {
    const data = new URLSearchParams(location.hash.slice(1)).get(SHARE_KEY);
    if (!data) return false;
    let r: Result;
    try {
      r = await session.loadJSON(await decodeShareData(data), [], "Loaded link");
    } catch (e) {
      r = { ok: false, message: `Error: could not read the link (${e instanceof Error ? e.message : String(e)})` };
    }
    show(r);
    if (!r.ok) return false;
    refresh([]);
    view.fit();
    return true;
  };
  window.addEventListener("hashchange", () => void loadSharedLink());

  const start = async () => {
    const loaded = await loadSharedLink();
    if (!loaded) {
      // Start with an empty graph.
      refresh([]);
      show({ ok: true, message: "Ready. Press N to add a qubit, or load an example." });
    }
    // From here on the address bar follows the drawing. An unreadable link is
    // left in place until the first change, so it can still be copied.
    shareReady = true;
    if (loaded) scheduleShareLink();
  };

  return { schedule: scheduleShareLink, copyLink: copyShareLink, start };
}
