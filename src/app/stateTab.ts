// The State tab: the table of qubits (its text comes from stateTable.ts).

import type { Page } from "./page";
import { stateTable, type StateFormat } from "./stateTable";
import { $, plural, tabOpen } from "./util";

export interface StateTab {
  /** How the tab and its CSV describe the state. */
  format(): StateFormat;
  /** Fill in the table, if the tab is showing. */
  render(): void;
}

export function setupStateTab({ session, view, run, whenFree }: Page): StateTab {
  /** How the State tab and its CSV describe the state: the way the graph is drawn. */
  const stateFormat = (): StateFormat => {
    if (view.nodeStyle !== "stabilizer" || !session.drawing) return "vop";
    return view.zxColors ? "zx" : view.showPhases ? "phases" : "stabilizer";
  };

  const renderStateTable = () => {
    if (!tabOpen("state")) return;
    const s = session.state;
    const n = s.numNodes;
    const limit = 300;
    const { format, headers, rows } = stateTable(
      stateFormat(),
      { vops: s.vertexOperators, adjacency: s.adjacencyList, stabilizers: n <= limit ? s.stabilizers : null },
      session.drawing,
      limit,
    );
    const drawing = format === "vop" ? null : session.drawing;
    const parts = [`${{ vop: "Vertex operators", stabilizer: "Stabilizer graph", phases: "Stabilizer graph", zx: "ZX diagram" }[format]}: ${plural(n, "qubit")}, ${plural((drawing?.edges ?? s.edges()).length, "edge")}.`];
    if (drawing?.rewrites.length) parts.push(`Same state as the stored graph, after ${plural(drawing.rewrites.length, "local complementation")}.`);
    if (format === "zx") parts.push("Edges between spiders of the same colour are Hadamard edges, the others plain wires.");
    if (n > limit) parts.push(`Showing the first ${limit}.`);
    $("#state-summary").textContent = parts.join(" ");
    $("#state-table thead tr").replaceChildren(
      ...headers.map((text) => {
        const th = document.createElement("th");
        th.textContent = text;
        return th;
      }),
    );
    const body = $("#state-table tbody");
    body.replaceChildren(
      ...rows.map((row, i) => {
        const tr = document.createElement("tr");
        const mark = session.markOf[i];
        const lost = mark === "lost";
        row.forEach((text, k) => {
          const td = document.createElement("td");
          td.textContent = lost && headers[k] === "Stabilizer" ? "lost" : text;
          if (headers[k] === "VOP" || headers[k] === "Stabilizer") td.className = "font-monospace";
          tr.append(td);
        });
        if (lost) tr.className = "lost";
        else if (mark) {
          // Z noise from a lost fusion: click the row (or its Z button) to switch it on or off.
          const flipped = mark === "flipped";
          tr.className = "noisy";
          tr.title = `Z noise from a lost fusion: ${flipped ? "flipped" : "not flipped"}. Click to ${flipped ? "remove the flip" : "flip"}.`;
          const z = tr.cells[0].appendChild(document.createElement("button"));
          z.type = "button";
          z.className = "noise-flip";
          z.textContent = "Z";
          z.setAttribute("aria-label", `Z noise on qubit ${i}`);
          z.setAttribute("aria-pressed", String(flipped));
          tr.addEventListener("click", () => {
            // Dragging over a stabilizer to copy it is not a click.
            if (!getSelection()?.toString()) whenFree(() => void run(session.flipNoise(i)));
          });
        }
        return tr;
      }),
    );
  };

  return { format: stateFormat, render: renderStateTable };
}
