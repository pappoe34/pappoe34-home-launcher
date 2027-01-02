// Works out where a narrator is in a text. Nobody publishes timings for these
// recordings, so this lines up the narrator's pauses with the punctuation.
const Sync = (() => {
  // Splits text into highlightable pieces: sentences, and long sentences at ; and :
  // Each piece is { from, to, end } with end "s" (sentence) or "c" (clause).
  function pieces(text) {
    const out = [];
    const stop = /([.!?…]+["'”’)\]]*|[;:]["'”’]?)(?=\s)/g;
    let from = 0, m;
    while ((m = stop.exec(text))) {
      const to = m.index + m[0].length, before = text.slice(from, to), clause = /[;:]/.test(m[1][0]);
      if (clause ? before.trim().length < 60 : /(^|[\s("“])(Mr|Mrs|Ms|Dr|St|Rev|Prof|Sr|Jr|vs|etc|No|Vol|pp?|cf|viz|i\.e|e\.g|[A-Z])\.$/.test(before) || /^\s+[a-z]/.test(text.slice(to, to + 4))) continue;
      out.push({ from, to, end: clause ? "c" : "s" });
      from = to;
    }
    if (text.slice(from).trim()) out.push({ from, to: text.length, end: "s" });
    return out.map(p => ({ ...p, from: p.from + text.slice(p.from).search(/\S/) }));
  }

  const STEP = 0.02;
  // Loudness in decibels for every 20 ms.
  function loudness(samples, rate) {
    const size = Math.round(rate * STEP), out = new Float32Array(Math.floor(samples.length / size));
    for (let i = 0; i < out.length; i++) {
      let sum = 0;
      for (let j = i * size; j < (i + 1) * size; j++) sum += samples[j] * samples[j];
      out[i] = 10 * Math.log10(sum / size + 1e-9);
    }
    return out;
  }
  // Silences long enough to be heard as a pause: [{ from, to }] in seconds.
  function pauses(level) {
    const sorted = Float32Array.from(level).sort(), at = q => sorted[Math.floor(q * (sorted.length - 1))];
    const quiet = at(0.05), loud = at(0.8), limit = quiet + 0.35 * (loud - quiet), out = [];
    let start = -1;
    for (let i = 0; i <= level.length; i++) {
      if (i < level.length && level[i] < limit) { if (start < 0) start = i; continue; }
      if (start >= 0 && (i - start) * STEP >= 0.16) out.push({ from: start * STEP, to: i * STEP });
      start = -1;
    }
    return out;
  }

  // units: [{ n: letters, end: "p" | "s" | "c" }]. Returns the start time of each unit.
  // fixes: [{ unit, time }] are moments the listener confirmed.
  // loose: how many units at the start and end the narrator may not read in this recording.
  function align(units, gaps, length, fixes = [], loose = [0, 0]) {
    const N = units.length, [lead, tail] = loose, SKIP = 0.9;
    const P = [{ from: 0, to: 0 }, ...gaps.filter(g => g.from > 0.05 && g.to < length - 0.05), { from: length, to: length }], M = P.length;
    const spoken = new Float64Array(M), long = new Int32Array(M);
    for (let i = 1; i < M; i++) {
      spoken[i] = spoken[i - 1] + P[i].from - P[i - 1].to;
      long[i] = long[i - 1] + (P[i].to - P[i].from > 0.75 ? 1 : 0);
    }
    const letters = new Float64Array(N + 1);
    units.forEach((u, i) => { letters[i + 1] = letters[i] + u.n; });
    const intro = Math.min(15, length * 0.1);
    const known = [{ n: letters[lead >> 1], t: intro }, ...fixes.map(f => ({ n: letters[f.unit], t: f.time })).sort((a, b) => a.n - b.n), { n: letters[N - (tail >> 1)], t: length - 4 }];
    const expect = n => {
      let i = 1;
      while (i < known.length - 1 && known[i].n < n) i++;
      const a = known[i - 1], b = known[i];
      return a.t + (b.t - a.t) * (n - a.n) / Math.max(1, b.n - a.n);
    };
    const read = letters[N - (tail >> 1)] - letters[lead >> 1];
    const slack = Math.max(45, length * (lead || tail ? 0.25 : 0.08)), ideal = { p: 0.9, s: 0.55, c: 0.35 };
    let rate = read / Math.max(1, spoken[M - 1] - intro), path = null;
    for (let round = 0; round < 2; round++) {
      const cost = Array.from({ length: N + 1 }, () => new Map()), back = Array.from({ length: N + 1 }, () => new Map());
      for (let p = 0; p < M && P[p].to < 60 + length * 0.05; p++) {
        const c = P[p].to / 30 + (p ? 1 - Math.min(1, P[p].to - P[p].from) : 0);
        for (let k = 0; k <= lead; k++) if (!k || units[k - 1].end === "p") cost[k].set(p, c + k * SKIP);
      }
      for (let k = 1; k <= N; k++) {
        const mid = expect(letters[k]), kind = units[k - 1].end;
        for (let m = 1; m <= 4 && m <= k; m++) {
          const want = (letters[k] - letters[k - m]) / rate, wide = 0.16 * want + 0.3;
          const hit = fixes.filter(f => f.unit >= k - m && f.unit < k);
          for (const [q, base] of cost[k - m]) {
            for (let p = q + 1; p < M; p++) {
              const took = spoken[p] - spoken[q];
              if (took > want * 1.9 + 1.5) break;
              if (Math.abs(P[p].from - mid) > slack || took < want * 0.45 - 0.5) continue;
              const z = Math.abs(took - want) / wide;
              let c = base + (z < 2.5 ? z * z / 2 : 2.5 * z - 3.125) + (m - 1) * 1.6 + 1.1 * (long[p - 1] - long[q]);
              c += 1.8 * (1 - Math.min(1, (P[p].to - P[p].from) / ideal[kind]));
              for (const f of hit) if (f.time < P[q].to - 0.7 || f.time > P[p].from + 0.7) c += 60;
              if (!(c >= cost[k].get(p))) { cost[k].set(p, c); back[k].set(p, q * 8 + m); }
            }
          }
        }
      }
      let best = -1, last = N, low = Infinity;
      for (let k = N; k >= N - tail && k > 0; k--) {
        if (units[k - 1].end !== "p") continue;
        for (const [p, c] of cost[k]) {
          const all = c + (N - k) * SKIP + Math.min(12, Math.max(0, length - P[p].from - 6) / 4);
          if (all < low) { low = all; best = p; last = k; }
        }
      }
      if (best < 0) break;
      path = new Array(N).fill(Infinity);
      let k = last, p = best;
      const end = P[p].from;
      while (back[k].has(p)) {
        const code = back[k].get(p), m = code & 7, q = code >> 3;
        for (let j = k - m; j < k; j++) path[j] = P[q].to + (P[p].from - P[q].to) * (letters[j] - letters[k - m]) / Math.max(1, letters[k] - letters[k - m]);
        k -= m; p = q;
      }
      for (let j = 0; j < k; j++) path[j] = -1;
      rate = (letters[last] - letters[k]) / Math.max(1, spoken[best] - spoken[p]);
      path.end = end;
      path.score = low / N;
      path.first = k; path.last = last;
    }
    return path || guess(units, length, fixes);
  }
  // Without the recording's pauses: assumes an even reading speed.
  function guess(units, length, fixes = []) {
    const total = units.reduce((n, u) => n + u.n, 0), known = [{ n: 0, t: Math.min(15, length * 0.1) }];
    let n = 0;
    const at = units.map(u => { const v = n; n += u.n; return v; });
    fixes.slice().sort((a, b) => a.unit - b.unit).forEach(f => known.push({ n: at[f.unit], t: f.time }));
    known.push({ n: total, t: length - 4 });
    return at.map(v => {
      let i = 1;
      while (i < known.length - 1 && known[i].n < v) i++;
      const a = known[i - 1], b = known[i];
      return a.t + (b.t - a.t) * (v - a.n) / Math.max(1, b.n - a.n);
    });
  }

  const ROMAN = { i: 1, v: 5, x: 10, l: 50, c: 100 };
  const number = w => /^[ivxlc]+$/.test(w) ? [...w].reduce((n, c, i, a) => n + (ROMAN[c] < (ROMAN[a[i + 1]] || 0) ? -ROMAN[c] : ROMAN[c]), 0) : w;
  const words = s => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/['’]/g, "").split(/[^a-z0-9]+/).filter(w => w && !/^(the|of|and|a|an|in|to|by|chapter|section|part|book)$/.test(w)).map(w => String(number(w.replace(/^0+(?=\d)/, ""))));
  function alike(a, b) {
    const x = new Set(words(a)), y = new Set(words(b));
    if (!x.size || !y.size) return 0;
    let same = 0;
    for (const w of x) if (y.has(w)) same += w.length > 3 ? 1 : 0.5;
    return Math.min(1, same / Math.min(x.size, y.size));
  }
  // tracks: [{ title, length }], heads: [{ title, at }] with at = letters before it.
  // Returns [{ from, to, part, parts }] as positions in heads, or null if they don't line up.
  // A chapter recorded in several parts gives each part the same from and to.
  function chapters(tracks, heads, total) {
    const plain = t => t.title.replace(/^\s*\d+\s*[-–.:]\s*/, "").replace(/[\s,([-]*\b(part|pt\.?)\s*[\divx]+[)\]]*\s*$/i, "").trim().toLowerCase();
    const groups = [];
    for (const t of tracks) {
      const g = groups[groups.length - 1];
      if (g && plain(t) && g.name === plain(t)) { g.parts.push(t.length); g.length += t.length; } else groups.push({ name: plain(t), title: plain(t), length: t.length, parts: [t.length] });
    }
    const plan = matchHeads(groups, heads, total);
    return plan && plan.flatMap((p, i) => {
      let before = 0;
      return groups[i].parts.map(len => { const q = { from: p.from, to: p.to, start: before / groups[i].length, stop: (before += len) / groups[i].length, parts: groups[i].parts.length }; return q; });
    });
  }
  function matchHeads(tracks, heads, total) {
    const T = tracks.length, H = heads.length, at = [...heads.map(h => h.at), total];
    if (!H || H < T * 0.6) return null;
    const like = tracks.map(t => heads.map(h => alike(t.title, h.title)));
    let best = null;
    for (let rate = 10; rate <= 19; rate++) {
      let prev = new Float64Array(H + 1).fill(Infinity), steps = [];
      // Text nobody reads (title page, contents) may be skipped at a small cost.
      for (let h = 0; h <= H; h++) prev[h] = h * 0.15 + 4 * at[h] / total;
      for (let t = 0; t < T; t++) {
        const next = new Float64Array(H + 1).fill(Infinity), src = new Int32Array(H + 1), gap = new Int32Array(H + 1);
        let low = Infinity, end = 0;
        for (let s = 0; s < H; s++) {
          if (s) low += 0.15 + 40 * (at[s] - at[s - 1]) / total;
          if (prev[s] <= low) { low = prev[s]; end = s; }
          gap[s] = end;
          if (low === Infinity) continue;
          const secs = Math.max(5, tracks[t].length - 12);
          for (let e = s + 1; e <= H; e++) {
            const off = Math.log(Math.max(1, at[e] - at[s]) / (secs * rate));
            if (off > 1.2) break;
            const c = low + Math.min(8, off * off / 0.045) - 4 * like[t][s] + 0.3 * (e - s);
            if (c < next[e]) { next[e] = c; src[e] = s; }
          }
        }
        steps.push({ src, gap });
        prev = next;
      }
      for (let e = 0; e <= H; e++) {
        const c = prev[e] + 20 * (total - at[e]) / total;
        if (c < (best ? best.cost : Infinity)) best = { cost: c, e, steps };
      }
    }
    if (!best) return null;
    const plan = [];
    for (let t = T - 1, e = best.e; t >= 0; t--) {
      const from = best.steps[t].src[e];
      plan.unshift({ from, to: e });
      e = best.steps[t].gap[from];
    }
    // A lone "Chapter 3" line just before the next chapter's title belongs to that chapter.
    for (let t = 0; t + 1 < T; t++)
      while (plan[t].to === plan[t + 1].from && plan[t].to - 1 > plan[t].from && at[plan[t].to] - at[plan[t].to - 1] < 60) { plan[t].to--; plan[t + 1].from--; }
    return plan;
  }
  return { pieces, loudness, pauses, align, guess, chapters, alike, STEP };
})();
if (typeof module !== "undefined") module.exports = Sync;
