// Directed graph over OSM ways, for traffic, the bus line and pedestrians.
// Pure data (no three.js), so it can be tested in Node.
//
// Nodes are the vertices shared by two or more ways (plus way ends); an edge is
// the polyline between two nodes. Two-way ways give an edge in each direction,
// linked by `rev`. Only the largest strongly connected part is kept, so an agent
// that keeps choosing outgoing edges can never get trapped.

const key = (p) => p[0].toFixed(2) + "," + p[1].toFixed(2);

export class Graph {
  // ways: [{ p: [[x,z]…], w, o?, n?, k }]   twoWay: ignore oneway tags (pedestrians)
  constructor(ways, { twoWay = false, strong = true } = {}) {
    const count = new Map();
    for (const w of ways) {
      w.p.forEach((p, i) => {
        const k = key(p);
        count.set(k, (count.get(k) || 0) + (i === 0 || i === w.p.length - 1 ? 2 : 1));
      });
    }
    this.nodes = [];
    const byKey = new Map();
    const node = (p) => {
      const k = key(p);
      let n = byKey.get(k);
      if (!n) byKey.set(k, (n = { id: this.nodes.length, x: p[0], z: p[1], out: [], in: [] }));
      if (n.id === this.nodes.length) this.nodes.push(n);
      return n;
    };
    let edges = [];
    for (const w of ways) {
      let piece = [w.p[0]];
      for (let i = 1; i < w.p.length; i++) {
        const p = w.p[i];
        if (Math.hypot(p[0] - piece.at(-1)[0], p[1] - piece.at(-1)[1]) > 0.05) piece.push(p);
        if (i === w.p.length - 1 || count.get(key(p)) >= 2) {
          if (piece.length >= 2) {
            const a = node(piece[0]), b = node(piece.at(-1));
            if (a !== b || piece.length > 2) {
              const f = makeEdge(a, b, piece, w);
              edges.push(f);
              if (twoWay || !w.o) {
                const r = makeEdge(b, a, piece.slice().reverse(), w);
                f.rev = r; r.rev = f;
                edges.push(r);
              }
            }
          }
          piece = [p];
        }
      }
    }
    // keep the largest strongly connected component
    for (const e of edges) { e.from.out.push(e); e.to.in.push(e); }
    const comp = scc(this.nodes);
    const size = new Map();
    for (const c of comp) size.set(c, (size.get(c) || 0) + 1);
    let big = -1, bigN = 0;
    for (const [c, n] of size) if (n > bigN) { big = c; bigN = n; }
    this.comp = comp;
    const keep = (n) => !strong || comp[n.id] === big;
    edges = edges.filter((e) => keep(e.from) && keep(e.to));
    for (const n of this.nodes) { n.out = n.out.filter((e) => keep(e.to)); n.in = n.in.filter((e) => keep(e.from)); }
    const kept = new Set(edges);
    for (const e of edges) if (e.rev && !kept.has(e.rev)) e.rev = null;
    edges.forEach((e, i) => (e.id = i));
    this.edges = edges;
    this.nodes = this.nodes.filter(keep);
    this.nodes.forEach((n, i) => (n.id = i));
  }

  // point on edge e at distance s: [x, z, dx, dz] (unit direction)
  at(e, s) {
    const c = e.cum, p = e.pts;
    s = Math.max(0, Math.min(e.len, s));
    let i = 1;
    while (i < c.length - 1 && c[i] < s) i++;
    const seg = c[i] - c[i - 1] || 1e-6, t = (s - c[i - 1]) / seg;
    const a = p[i - 1], b = p[i];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, (b[0] - a[0]) / seg, (b[1] - a[1]) / seg];
  }

  // closest edge to (x, z): { e, s, d, side } — side > 0 when the point is on the edge's left
  nearest(x, z, test = () => true) {
    let best = null;
    for (const e of this.edges) {
      if (!test(e)) continue;
      const p = e.pts;
      for (let i = 1; i < p.length; i++) {
        const [ax, az] = p[i - 1], [bx, bz] = p[i], ex = bx - ax, ez = bz - az, l2 = ex * ex + ez * ez || 1e-9;
        const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / l2));
        const px = ax + ex * t, pz = az + ez * t, d = Math.hypot(x - px, z - pz);
        if (!best || d < best.d) best = { e, s: e.cum[i - 1] + Math.sqrt(l2) * t, d, side: (x - px) * ez - (z - pz) * ex };
      }
    }
    return best;
  }

  // Dijkstra from a node: { dist: Float64Array, prev: edge per node }
  fromNode(src) {
    const n = this.nodes.length, dist = new Float64Array(n).fill(Infinity), prev = new Array(n).fill(null);
    dist[src.id] = 0;
    const heap = new Heap();
    heap.push(0, src.id);
    while (heap.size) {
      const [d, u] = heap.pop();
      if (d > dist[u]) continue;
      for (const e of this.nodes[u].out) {
        const v = e.to.id, nd = d + e.len;
        if (nd < dist[v]) { dist[v] = nd; prev[v] = e; heap.push(nd, v); }
      }
    }
    return { dist, prev };
  }

  // edge list leading from node a to node b, using a fromNode() result for a
  pathTo(tree, b) {
    const out = [];
    let n = b;
    while (tree.prev[n.id]) { const e = tree.prev[n.id]; out.push(e); n = e.from; }
    return out.reverse();
  }

  // a random onward edge at the end of e (no U-turn unless it is a dead end)
  next(e, rnd = Math.random, avoid = null) {
    const opts = e.to.out.filter((o) => o !== e.rev && (!avoid || !avoid(o)));
    if (!opts.length) return e.rev || e.to.out[0];
    // prefer carrying on straight and bigger roads a little
    let total = 0;
    const w = opts.map((o) => {
      const turn = e.dir[0] * o.dir0[0] + e.dir[1] * o.dir0[1];
      const v = (1.2 + turn) * (o.w > 6 ? 1.5 : 1);
      total += v;
      return v;
    });
    let r = rnd() * total;
    for (let i = 0; i < opts.length; i++) if ((r -= w[i]) <= 0) return opts[i];
    return opts.at(-1);
  }
}

function makeEdge(from, to, pts, way) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const len = cum.at(-1) || 1e-6;
  const unit = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
  return {
    from, to, pts, cum, len,
    w: way.w, k: way.k, n: way.n, oneway: !!way.o, way, rev: null,
    dir0: unit(pts[0], pts[1]), // heading leaving `from`
    dir: unit(pts.at(-2), pts.at(-1)), // heading arriving at `to`
  };
}

// Iterative Tarjan: component index per node id
function scc(nodes) {
  const n = nodes.length, index = new Int32Array(n).fill(-1), low = new Int32Array(n), on = new Uint8Array(n), comp = new Int32Array(n).fill(-1);
  const stack = [];
  let idx = 0, c = 0;
  for (let s = 0; s < n; s++) {
    if (index[s] >= 0) continue;
    const work = [[s, 0]];
    while (work.length) {
      const top = work.at(-1), v = top[0];
      if (top[1] === 0) { index[v] = low[v] = idx++; stack.push(v); on[v] = 1; }
      const out = nodes[v].out;
      if (top[1] < out.length) {
        const w = out[top[1]++].to.id;
        if (index[w] < 0) work.push([w, 0]);
        else if (on[w]) low[v] = Math.min(low[v], index[w]);
        continue;
      }
      work.pop();
      if (work.length) { const u = work.at(-1)[0]; low[u] = Math.min(low[u], low[v]); }
      if (low[v] === index[v]) {
        let w;
        do { w = stack.pop(); on[w] = 0; comp[w] = c; } while (w !== v);
        c++;
      }
    }
  }
  return comp;
}

class Heap {
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  push(k, v) {
    const K = this.k, V = this.v;
    let i = K.length;
    K.push(k); V.push(v);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (K[p] <= k) break;
      K[i] = K[p]; V[i] = V[p]; i = p;
    }
    K[i] = k; V[i] = v;
  }
  pop() {
    const K = this.k, V = this.v, rk = K[0], rv = V[0], lk = K.pop(), lv = V.pop();
    if (K.length) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= K.length) break;
        if (c + 1 < K.length && K[c + 1] < K[c]) c++;
        if (K[c] >= lk) break;
        K[i] = K[c]; V[i] = V[c]; i = c;
      }
      K[i] = lk; V[i] = lv;
    }
    return [rk, rv];
  }
}

// Follows a chain of edges. `path[0]` is the current edge, `s` the distance along it.
// `extend()` is called whenever fewer than 3 edges are queued.
export class Route {
  constructor(graph, edge, s, extend) {
    this.g = graph;
    this.path = [edge];
    this.s = s;
    this.extend = extend;
    this.fill();
  }
  fill() { let guard = 0; while (this.path.length < 4 && guard++ < 8) this.path.push(this.extend(this.path.at(-1))); }
  get edge() { return this.path[0]; }
  advance(ds) {
    this.s += ds;
    let passed = 0;
    while (this.s > this.path[0].len && this.path.length > 1) {
      this.s -= this.path[0].len;
      this.path.shift();
      passed++;
      this.fill();
    }
    return passed;
  }
  // point d metres ahead along the queued edges, offset `lane` to the left: [x, z, dx, dz, edge]
  ahead(d, lane = 0) {
    let s = this.s + d, i = 0;
    while (i < this.path.length - 1 && s > this.path[i].len) { s -= this.path[i].len; i++; }
    const e = this.path[i], p = this.g.at(e, s), off = typeof lane === "function" ? lane(e) : lane;
    return [p[0] + p[3] * off, p[1] - p[2] * off, p[2], p[3], e];
  }
}

// Random sample points (every ~step m) bucketed in a grid, to find spawn spots near the player
export class SpawnGrid {
  constructor(graph, step = 12, cell = 40, test = () => true) {
    this.cell = cell;
    this.g = new Map();
    for (const e of graph.edges) {
      if (!test(e)) continue;
      for (let s = step / 2; s < e.len; s += step) {
        const [x, z] = graph.at(e, s), k = Math.floor(x / cell) * 100003 + Math.floor(z / cell);
        if (!this.g.has(k)) this.g.set(k, []);
        this.g.get(k).push({ e, s, x, z });
      }
    }
  }
  // a random sample between r0 and r1 from (x, z) that passes ok(sample)
  pick(x, z, r0, r1, ok = () => true, rnd = Math.random) {
    const c = this.cell, cells = [];
    for (let i = Math.floor((x - r1) / c); i <= Math.floor((x + r1) / c); i++)
      for (let j = Math.floor((z - r1) / c); j <= Math.floor((z + r1) / c); j++) {
        const l = this.g.get(i * 100003 + j);
        if (l) cells.push(l);
      }
    if (!cells.length) return null;
    for (let t = 0; t < 40; t++) {
      const l = cells[Math.floor(rnd() * cells.length)], p = l[Math.floor(rnd() * l.length)];
      const d = Math.hypot(p.x - x, p.z - z);
      if (d >= r0 && d <= r1 && ok(p)) return p;
    }
    return null;
  }
}
