// Web Worker that runs the simulator, so long operations on large graphs
// don't freeze the page. Requests are answered in the order they arrive.

import { initGraphSim } from "../core/graphsim";
import { SessionHost, type Request } from "./sessionHost";

const ready = initGraphSim().then(() => new SessionHost());

self.onmessage = async (e: MessageEvent<Request>) => {
  let host: SessionHost;
  try {
    host = await ready;
  } catch (err) {
    if (e.data.id) self.postMessage({ id: e.data.id, error: `could not load the simulator (${err})` });
    return;
  }
  const res = host.handle(e.data);
  if (res) self.postMessage(res);
};
