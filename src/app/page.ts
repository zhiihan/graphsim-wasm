// What the parts of the page share. main.ts makes it and hands it to each
// setup function, so a part never has to know about the others.

import type { GraphView } from "./graphView";
import type { RemoteSession } from "./remoteSession";
import type { Operation, Result } from "./sessionData";

export interface Page {
  session: RemoteSession;
  view: GraphView;
  /** Show a message in the status bar. */
  show(r: Result): void;
  /** Redraw the graph and every open tab. `keep`: the qubits to leave selected. */
  refresh(keep?: number[]): void;
  /** Show an operation's result and redraw if it changed anything. */
  run(pending: Result | Promise<Result>, keep?: number[]): Promise<Result>;
  /** Run an edit once the worker is free, after any edits already waiting. */
  whenFree(edit: () => void): void;
  /** Apply an operation to the selection. */
  apply(op: Operation): void;
  undo(): void;
  redo(): void;
  /** Copy text to the system clipboard; `what` names it in the status bar. */
  copyText(text: string, what: string): Promise<void>;
}
