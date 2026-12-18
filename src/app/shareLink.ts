// Share links: the whole drawing (state, positions, styles, labels and
// groups, but not the move log) packed into the URL hash as #graph=<data>. The data is
// compact JSON, compressed with deflate and written as base64url, so links
// stay short. No DOM code here, so it can be unit tested.

import type { Session } from "./session";

export const SHARE_KEY = "graph";

/** Compact form of Session.toJSON. */
interface Payload {
  v: 1;
  /** VOP of each qubit, space separated. */
  o: string;
  /** Edges, flattened: [u0, v0, u1, v1, …]. */
  e?: number[];
  /** Positions rounded to whole pixels, flattened: [x0, y0, x1, y1, …]. */
  p?: number[];
  /** Style definitions, when not the starter set. */
  st?: unknown;
  /** Style id of each qubit (null for none), when any is set. */
  so?: (string | null)[];
  /** Label of each qubit (null for none), when any is set. */
  lb?: (string | null)[];
  /** Group definitions, when there are any. */
  g?: unknown;
  /** Group id of each qubit (null for none). */
  go?: (string | null)[];
}

function payload(session: Session): Payload {
  const json = session.toJSON();
  const nodes = json.nodes.map((n) => (n.data ?? {}) as Record<string, any>);
  const p: Payload = { v: 1, o: nodes.map((d) => d.vop ?? "IA").join(" ") };
  if (json.links.length) p.e = json.links.flatMap((l) => [l.source, l.target]);
  if (nodes.length) p.p = nodes.flatMap((d) => [Math.round(d.position?.x ?? 0), Math.round(d.position?.y ?? 0)]);
  const attrs = (json as { attrs?: { styles?: unknown; groups?: unknown } }).attrs;
  if (attrs?.styles) p.st = attrs.styles;
  if (attrs?.groups) p.g = attrs.groups;
  const column = (key: string) => {
    const col = nodes.map((d) => (d[key] as string | undefined) ?? null);
    return col.some((x) => x !== null) ? col : undefined;
  };
  const so = column("style");
  const lb = column("label");
  const go = column("group");
  if (so) p.so = so;
  if (lb) p.lb = lb;
  if (go) p.go = go;
  return p;
}

/** Turn a payload back into node-link JSON (as Session.toJSON writes). */
function unpack(p: any): object {
  if (!p || typeof p !== "object" || p.v !== 1 || typeof p.o !== "string") throw new Error("not a graph link");
  const vops = p.o ? p.o.split(" ") : [];
  const n = vops.length;
  const at = (a: unknown, i: number) => (Array.isArray(a) ? a[i] : undefined);
  const nodes = vops.map((vop: string, i: number) => {
    const data: Record<string, unknown> = { vop };
    const x = at(p.p, 2 * i);
    const y = at(p.p, 2 * i + 1);
    if (Number.isFinite(x) && Number.isFinite(y)) data.position = { x, y };
    for (const [key, col] of [
      ["style", p.so],
      ["label", p.lb],
      ["group", p.go],
    ] as const) {
      const v = at(col, i);
      if (typeof v === "string") data[key] = v;
    }
    return { id: i, data };
  });
  const flat: unknown[] = Array.isArray(p.e) ? p.e : [];
  const links = [];
  for (let i = 0; i + 1 < flat.length; i += 2) {
    const [u, v] = [flat[i], flat[i + 1]];
    if (!Number.isInteger(u) || !Number.isInteger(v) || (u as number) < 0 || (v as number) < 0 || (u as number) >= n || (v as number) >= n)
      throw new Error("an edge refers to an unknown qubit");
    links.push({ source: u, target: v });
  }
  const attrs: Record<string, unknown> = {};
  if (p.st !== undefined) attrs.styles = p.st;
  if (p.g !== undefined) attrs.groups = p.g;
  return { directed: false, multigraph: false, attrs, nodes, links };
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

function toBase64Url(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function pack(p: Payload): Promise<string> {
  return toBase64Url(await pipe(new TextEncoder().encode(JSON.stringify(p)), new CompressionStream("deflate-raw")));
}

/** The hash for a link that rebuilds the session's drawing, without the "#". */
export async function encodeShareHash(session: Session): Promise<string> {
  return `${SHARE_KEY}=${await pack(payload(session))}`;
}

/** Read the data of a #graph= hash as node-link JSON for Session.loadJSON. */
export async function decodeShareData(data: string): Promise<object> {
  let p: unknown;
  try {
    const bytes = await pipe(fromBase64Url(data), new DecompressionStream("deflate-raw"));
    p = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error("the link is damaged or incomplete");
  }
  return unpack(p);
}
