/* Where the points come from, against who is on the floor (Scoring tab).
   Reads engine.js events (each point has exactly one source, so the sources add up to the score).
   USUAL = league average points per possession from each source, 106 games of 2026/27 to 27 Dec 2026. */
(function (root) {
  const SRC = [["rim", "At the rim"], ["two", "Other twos"], ["three", "Threes"], ["ft", "Free throws"],
    ["fast", "Fast break"], ["tov", "After turnovers"], ["second", "Second chance"]];
  const USUAL = { rim: 0.159, two: 0.147, three: 0.257, ft: 0.144, fast: 0.056, tov: 0.177, second: 0.169 };
  const MINPOSS = 8, BIG = 3;                               // when the sentence on top may speak: possessions, points over/under usual

  // scorer = the team whose points we look at; keep(e) = which events and stints count
  function sources(A, scorer, keep) {
    const ev = A.events.filter(e => e.n === scorer && keep(e));
    const poss = ev.filter(e => e.k === "poss").length;
    const sec = A.stints.filter(keep).reduce((s, x) => s + x.dt, 0);
    const rows = SRC.map(([k, label]) => {
      const e = ev.filter(x => x.pts && x.src === k), who = {};
      for (const x of e) if (x.sid != null) who[x.sid] = (who[x.sid] || 0) + x.pts;
      const top = Object.entries(who).sort((a, b) => b[1] - a[1])[0];
      const pts = e.reduce((s, x) => s + x.pts, 0), usual = USUAL[k] * poss;
      return { k, label, pts, usual, diff: pts - usual, top: top ? { p: A.players[top[0]], pts: top[1] } : null };
    });
    const zone = {};
    for (const k of ["rim", "two", "three", "ft"]) { const e = ev.filter(x => x.zone === k); zone[k] = [e.filter(x => x.pts).length, e.length]; }
    const pts = rows.reduce((s, r) => s + r.pts, 0), sorted = [...rows].sort((a, b) => b.diff - a.diff);
    const over = poss >= MINPOSS && sorted[0].diff >= BIG ? sorted[0] : null;
    const last = sorted[sorted.length - 1], under = poss >= MINPOSS && last.diff <= -BIG ? last : null;
    return { poss, sec, pts, rows, zone, tov: ev.filter(e => e.k === "tov").length, over, under, early: poss < MINPOSS };
  }

  // the run being played now: how they scored, and what our possessions gave since our last points
  function runNow(A, u) {
    const r = A.run;
    if (!r || r.team !== 3 - u || r.pts < 6) return null;
    let i = A.events.length - 1;
    while (i >= 0 && !(A.events[i].n === u && A.events[i].pts)) i--;
    const ev = A.events.slice(i + 1), src = {}, ours = { tov: 0, rim: 0, two: 0, three: 0, ft: 0 };
    for (const e of ev) {
      if (e.n !== u && e.pts) src[e.src] = (src[e.src] || 0) + e.pts;
      if (e.n === u && e.k === "tov") ours.tov++;
      if (e.n === u && e.zone && !e.pts) ours[e.zone]++;
    }
    return { pts: r.pts, from: r.from, src: SRC.filter(([k]) => src[k]).map(([k, label]) => [label, src[k]]).sort((a, b) => b[1] - a[1]), ours };
  }

  // minutes and points allowed/scored with each of our centres; centreOf(list of our player ids) names the centre of a five
  function byCentre(A, u, scorer, keep, centreOf) {
    const memo = {}, c = x => (memo[x.on[u]] = memo[x.on[u]] || centreOf(x.on[u].split(",")));
    const ids = [...new Set(A.stints.filter(keep).map(c).filter(Boolean).map(p => p.sid))];
    return ids.map(sid => ({ p: A.players[sid], ...sources(A, scorer, x => { const q = c(x); return keep(x) && q && q.sid === sid; }) }))
      .filter(x => x.sec > 0).sort((a, b) => b.sec - a.sec);
  }

  root.LiveSources = { SRC, USUAL, sources, runNow, byCentre };
  if (typeof module !== "undefined") module.exports = root.LiveSources;
})(typeof window !== "undefined" ? window : globalThis);
