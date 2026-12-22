// Share links: the whole drawing (state, positions, styles, labels and
// groups, but not the move log) packed into the URL hash as #graph=<data>.
// No DOM code here, so it can be unit tested.
//
// The data is a small binary format, compressed with deflate and written as
// base64url. All integers are unsigned LEB128 varints; signed ones are
// zigzag-encoded first.
//
//   version (2)
//   n, the number of qubits
//   for each qubit, its VOP as its index in CLIFFORDS
//   for each qubit u: its number of neighbours v > u, then those v in
//     increasing order, each as the gap from the one before (starting at u)
//   g, the largest step all coordinates are multiples of (0 if all are 0);
//     then for each qubit, x/g and y/g as signed differences from the
//     qubit before (starting at 0, 0)
//   length of the extras, then the extras: UTF-8 JSON with style and group
//     definitions and each qubit's style, label and group (length 0 if none)
//
// Positions are rounded to whole pixels. Layouts and grid snapping put
// qubits on multiples of 20 or 80, so dividing by g and storing differences
// leaves mostly small, repeated numbers, which deflate packs tightly.

import { CLIFFORDS } from "../core/clifford";
import type { NodeLinkJSON } from "../core/clusterState";

/** Anything that writes node-link JSON with positions and extras, like Session. */
interface Drawing {
  toJSON(): NodeLinkJSON;
}

export const SHARE_KEY = "graph";
const VERSION = 2;

class Writer {
  private bytes: number[] = [];
  uint(v: number) {
    while (v >= 0x80) {
      this.bytes.push((v % 0x80) | 0x80);
      v = Math.floor(v / 0x80);
    }
    this.bytes.push(v);
  }
  int(v: number) {
    this.uint(v < 0 ? -2 * v - 1 : 2 * v);
  }
  raw(b: Uint8Array) {
    for (const x of b) this.bytes.push(x);
  }
  done() {
    return Uint8Array.from(this.bytes);
  }
}

class Reader {
  private i = 0;
  constructor(private bytes: Uint8Array) {}
  uint(): number {
    let v = 0;
    for (let shift = 1; ; shift *= 0x80) {
      if (this.i >= this.bytes.length) throw new Error("the link is incomplete");
      const b = this.bytes[this.i++];
      v += (b & 0x7f) * shift;
      if (b < 0x80) return v;
      if (shift > 2 ** 42) throw new Error("the link is damaged");
    }
  }
  int(): number {
    const u = this.uint();
    return u % 2 ? -(u + 1) / 2 : u / 2;
  }
  raw(len: number): Uint8Array {
    if (this.i + len > this.bytes.length) throw new Error("the link is incomplete");
    return this.bytes.subarray(this.i, (this.i += len));
  }
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

const COLUMNS = [
  ["so", "style"],
  ["lb", "label"],
  ["go", "group"],
  ["mk", "mark"],
] as const;

function encode(session: Drawing): Uint8Array {
  const json = session.toJSON();
  const nodes = json.nodes.map((n) => (n.data ?? {}) as Record<string, any>);
  const n = nodes.length;
  const w = new Writer();
  w.uint(VERSION);
  w.uint(n);

  const index = new Map(CLIFFORDS.map((c, i) => [c.name, i]));
  for (const d of nodes) w.uint(index.get(d.vop ?? "IA") ?? 0);

  const higher: number[][] = Array.from({ length: n }, () => []);
  for (const { source: u, target: v } of json.links) higher[Math.min(u, v)].push(Math.max(u, v));
  higher.forEach((vs, u) => {
    vs.sort((a, b) => a - b);
    w.uint(vs.length);
    let prev = u;
    for (const v of vs) {
      w.uint(v - prev - 1);
      prev = v;
    }
  });

  const coords = nodes.flatMap((d) => [Math.round(d.position?.x ?? 0), Math.round(d.position?.y ?? 0)]);
  const g = coords.reduce((a, c) => gcd(a, Math.abs(c)), 0);
  w.uint(g);
  if (g) {
    let px = 0;
    let py = 0;
    for (let i = 0; i < n; i++) {
      const x = coords[2 * i] / g;
      const y = coords[2 * i + 1] / g;
      w.int(x - px);
      w.int(y - py);
      [px, py] = [x, y];
    }
  }

  const attrs = (json as { attrs?: { styles?: unknown; groups?: unknown } }).attrs;
  const extras: Record<string, unknown> = {};
  if (attrs?.styles) extras.st = attrs.styles;
  if (attrs?.groups) extras.g = attrs.groups;
  for (const [key, field] of COLUMNS) {
    const col = nodes.map((d) => (d[field] as string | undefined) ?? null);
    if (col.some((x) => x !== null)) extras[key] = col;
  }
  const extra = Object.keys(extras).length ? new TextEncoder().encode(JSON.stringify(extras)) : new Uint8Array();
  w.uint(extra.length);
  w.raw(extra);
  return w.done();
}

/** Turn the binary format back into node-link JSON (as Session.toJSON writes). */
function decode(bytes: Uint8Array): object {
  const r = new Reader(bytes);
  if (r.uint() !== VERSION) throw new Error("the link is from an unknown version");
  const n = r.uint();
  // Every qubit takes at least two bytes, so a larger n can only be damage.
  if (n > bytes.length) throw new Error("the link is damaged");

  const nodes = Array.from({ length: n }, (_, i) => {
    const vop = CLIFFORDS[r.uint()]?.name;
    if (!vop) throw new Error("the link is damaged");
    return { id: i, data: { vop } as Record<string, unknown> };
  });

  const links: { source: number; target: number }[] = [];
  for (let u = 0; u < n; u++) {
    let v = u;
    for (let k = r.uint(); k > 0; k--) {
      v += r.uint() + 1;
      if (v >= n) throw new Error("an edge refers to an unknown qubit");
      links.push({ source: u, target: v });
    }
  }

  const g = r.uint();
  let x = 0;
  let y = 0;
  for (const node of nodes) {
    if (g) {
      x += r.int();
      y += r.int();
    }
    node.data.position = { x: x * g, y: y * g };
  }

  const attrs: Record<string, unknown> = {};
  const len = r.uint();
  if (len) {
    const e = JSON.parse(new TextDecoder().decode(r.raw(len)));
    if (e?.st !== undefined) attrs.styles = e.st;
    if (e?.g !== undefined) attrs.groups = e.g;
    nodes.forEach((node, i) => {
      for (const [key, field] of COLUMNS) {
        const v = Array.isArray(e?.[key]) ? e[key][i] : undefined;
        if (typeof v === "string") node.data[field] = v;
      }
    });
  }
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

/** The hash for a link that rebuilds the session's drawing, without the "#". */
export async function encodeShareHash(session: Drawing): Promise<string> {
  return `${SHARE_KEY}=${toBase64Url(await pipe(encode(session), new CompressionStream("deflate-raw")))}`;
}

/** Read the data of a #graph= hash as node-link JSON for Session.loadJSON. */
export async function decodeShareData(data: string): Promise<object> {
  let bytes: Uint8Array;
  try {
    bytes = await pipe(fromBase64Url(data), new DecompressionStream("deflate-raw"));
  } catch {
    throw new Error("the link is damaged or incomplete");
  }
  return decode(bytes);
}
