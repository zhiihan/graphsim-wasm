// Loading and saving: the Load script and Move log dialogs, opening,
// importing and dropping files, and File > Export as.

import { toPyzxJSON, toTikz, zxDiagram, type ZXDiagram } from "../core/zxExport";
import { openDialog } from "./dialogs";
import type { Page } from "./page";
import type { StateFormat } from "./stateTable";
import { $, download } from "./util";

export interface FilesDeps {
  /** Open the Import Stim circuit dialog with this text. */
  openStim: (text: string) => void;
  /** How the State tab's CSV describes the state. */
  stateFormat: () => StateFormat;
}

export interface Files {
  /** Clear the graph, after asking. */
  resetGraph(): void;
  loadExample(script: string): void;
  /** File > Export as, by kind of file. */
  exporters: Record<string, () => void>;
}

export function setupFiles({ session, view, show, run, refresh, copyText }: Page, { openStim, stateFormat }: FilesDeps): Files {
  // Load
  const loadText = async (text: string, layout = true) => {
    const r = await session.loadText(text);
    show(r);
    if (!r.ok) return false;
    const dialog = $<HTMLDialogElement>("#dialog-load");
    if (dialog.open) dialog.close();
    refresh([]);
    const hasPositions = text.trim().startsWith("{") || text.trim().startsWith("[");
    if (layout && !hasPositions && session.state.numNodes > 0) {
      view.runLayout(session.state.numNodes > 300 ? "grid" : "force");
    } else view.fit();
    return true;
  };

  $("#load-button").addEventListener("click", () => void loadText($<HTMLTextAreaElement>("#load-input").value));
  const resetGraph = () => {
    if (session.state.numNodes > 0 && !confirm("Clear the graph? You can undo this.")) return;
    run(session.reset(), []);
  };
  const loadExample = (script: string) => {
    $<HTMLTextAreaElement>("#load-input").value = script;
    void loadText(script);
  };

  const readFile = async (file: File) => {
    if (file.size > 20 * 1024 * 1024) return show({ ok: false, message: "Error: file is larger than 20 MB" });
    if (/\.stim$/i.test(file.name)) return openStim(await file.text());
    await loadText(await file.text());
  };
  /** Add the graph in a JSON file to the current one (see Session.importJSON). */
  const importFile = async (file: File) => {
    if (file.size > 20 * 1024 * 1024) return show({ ok: false, message: "Error: file is larger than 20 MB" });
    const name = file.name.replace(/\.json$/i, "");
    const before = session.state.numNodes;
    const r = await session.importJSON(await file.text(), name);
    show(r);
    if (!r.ok) return;
    const dialog = $<HTMLDialogElement>("#dialog-load");
    if (dialog.open) dialog.close();
    const added = [...Array(session.state.numNodes - before).keys()].map((i) => before + i);
    refresh(added);
    view.fit();
  };
  $<HTMLInputElement>("#import-input").addEventListener("change", (e) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (f) void importFile(f);
    (e.target as HTMLInputElement).value = "";
  });
  $<HTMLInputElement>("#file-input").addEventListener("change", (e) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (f) void readFile(f);
    (e.target as HTMLInputElement).value = "";
  });

  const dropHint = $("#drop-hint");
  window.addEventListener("dragover", (e) => {
    if (!e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    dropHint.hidden = false;
  });
  window.addEventListener("dragleave", (e) => {
    if (e.relatedTarget === null) dropHint.hidden = true;
  });
  window.addEventListener("drop", (e) => {
    e.preventDefault();
    dropHint.hidden = true;
    const f = e.dataTransfer?.files?.[0];
    if (f) void readFile(f);
  });

  // Move log
  $("#copy-log").addEventListener("click", () => void copyText(session.log.join("\n"), "the move log"));
  $("#log-to-input").addEventListener("click", () => {
    $<HTMLTextAreaElement>("#load-input").value = session.log.join("\n");
    openDialog("load");
  });

  // Export
  /** The current state as a ZX diagram (its stabilizer graph in ZX colours), at the drawn positions. */
  const exportZX = async (save: (d: ZXDiagram) => void) => {
    try {
      save(zxDiagram(await session.stabilizerGraph(), session.positions));
    } catch (e) {
      show({ ok: false, message: `Error: ${(e as Error).message}` });
    }
  };
  const exporters: Record<string, () => void> = {
    json: () => download("clustersim.json", JSON.stringify(session.toJSON(), null, 1), "application/json"),
    txt: () => download("clustersim.txt", session.log.join("\n") + "\n", "text/plain"),
    svg: () => download("clustersim.svg", view.svg(), "image/svg+xml"),
    png: () => download("clustersim.png", view.png(), "image/png"),
    csv: () =>
      void session.toCSV(stateFormat()).then(
        (csv) => download("clustersim.csv", csv, "text/csv"),
        (e) => show({ ok: false, message: `Error: ${e instanceof Error ? e.message : e}` }),
      ),
    py: () => download("clustersim.py", session.toPython(), "text/x-python"),
    pyzx: () => void exportZX((d) => download("clustersim.zxg", toPyzxJSON(d), "application/json")),
    tikz: () => void exportZX((d) => download("clustersim.tex", toTikz(d), "application/x-tex")),
  };
  $("#state-csv").addEventListener("click", exporters.csv);
  $("#state-python").addEventListener("click", () => void copyText(session.toPython(), "a Python script that builds this state"));

  return { resetGraph, loadExample, exporters };
}
