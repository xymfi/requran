// Plans the campus bus loop over the OSM bus stops (pure data, testable in Node).
// Stops are snapped to the drivable graph on the side the bus door opens to
// (the left, as Malaysia drives on the left), then ordered into one loop with
// a nearest-neighbour tour improved by 2-opt / or-opt on real driving distances.

export function planBusLine(graph, stops, { merge = 16, snap = 20, usable = () => true } = {}) {
  // 1. merge stops on top of each other (both sides of a road, duplicates), keep the named one
  const list = [];
  for (const s of stops) {
    const near = list.find((o) => Math.hypot(o.p[0] - s.p[0], o.p[1] - s.p[1]) < merge);
    if (near) { if (!near.n && s.n) near.n = s.n; continue; }
    list.push({ p: s.p.slice(), n: s.n || "" });
  }

  // 2. snap: the edge whose left side the stop stands on
  const snapped = [];
  for (const s of list) {
    const hit = graph.nearest(s.p[0], s.p[1], (e) => usable(e));
    if (!hit || hit.d > snap) continue;
    let { e, s: at } = hit;
    if (hit.side < 0 && e.rev) { at = e.len - at; e = e.rev; }
    at = Math.max(4, Math.min(e.len - 2, at));
    snapped.push({ ...s, e, s: at });
  }
  if (snapped.length < 2) return null;

  // 3. driving distance between every pair
  const trees = snapped.map((a) => graph.fromNode(a.e.to));
  const n = snapped.length;
  const cost = (i, j) => {
    const a = snapped[i], b = snapped[j];
    if (a.e === b.e && b.s > a.s) return b.s - a.s;
    return a.e.len - a.s + trees[i].dist[b.e.from.id] + b.s;
  };
  const C = [];
  for (let i = 0; i < n; i++) { C.push([]); for (let j = 0; j < n; j++) C[i].push(i === j ? 0 : cost(i, j)); }
  const total = (t) => { let c = 0; for (let k = 0; k < t.length; k++) c += C[t[k]][t[(k + 1) % t.length]]; return c; };

  // 4. tour: best nearest-neighbour start, then local improvement
  let tour = null;
  for (let start = 0; start < n; start++) {
    const t = [start], used = new Set(t);
    while (t.length < n) {
      let best = -1;
      for (let j = 0; j < n; j++) if (!used.has(j) && (best < 0 || C[t.at(-1)][j] < C[t.at(-1)][best])) best = j;
      t.push(best); used.add(best);
    }
    if (!tour || total(t) < total(tour)) tour = t;
  }
  for (let improved = true, guard = 0; improved && guard < 50; guard++) {
    improved = false;
    const base = total(tour);
    // or-opt: move a run of 1–3 stops elsewhere
    for (let len = 1; len <= 3 && !improved; len++)
      for (let i = 0; i + len <= n && !improved; i++) {
        const run = tour.slice(i, i + len), rest = tour.slice(0, i).concat(tour.slice(i + len));
        for (let k = 0; k <= rest.length; k++) {
          const t = rest.slice(0, k).concat(run, rest.slice(k));
          if (total(t) < base - 0.5) { tour = t; improved = true; break; }
        }
      }
    // 2-opt: reverse a section
    for (let i = 1; i < n - 1 && !improved; i++)
      for (let j = i + 1; j < n && !improved; j++) {
        const t = tour.slice(0, i).concat(tour.slice(i, j + 1).reverse(), tour.slice(j + 1));
        if (total(t) < base - 0.5) { tour = t; improved = true; }
      }
  }

  // 5. stitch the loop of edges; each stop gets its index in the loop
  const order = tour.map((i) => ({ ...snapped[i], tree: trees[i] }));
  const loop = [order[0].e];
  order[0].li = 0;
  for (let k = 0; k < n; k++) {
    const a = order[k], b = order[(k + 1) % n], last = k === n - 1;
    if (!last && a.e === b.e && b.s > a.s) { b.li = a.li; continue; }
    for (const e of graph.pathTo(a.tree, b.e.from)) loop.push(e);
    if (!last) { loop.push(b.e); b.li = loop.length - 1; }
  }
  for (const o of order) delete o.tree;
  const length = loop.reduce((s, e) => s + e.len, 0);
  return { stops: order, loop, length };
}
