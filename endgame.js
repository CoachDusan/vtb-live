/* End-of-game card: last 4:00 of Q4 within 10 points, and every overtime.
   cfg.ft = { feed person id: [made, attempts] } this season before this game; cfg.cl = { team code: { n: close games,
   p: { person id: [made, attempts] } } } field goals in the last 5:00 of Q4/OT with the margin at 5 or less. Both travel in the link.
   A small free-throw sample is pulled towards the league average (K attempts at LG_FT) for the ORDER only; the card
   shows the real makes and attempts. */
(function (root) {
  const LG_FT = 0.746, K = 15, LAST = 2160, WITHIN = 10;
  const active = A => A.started && !A.final && (A.period > 4 || (A.period === 4 && A.clock >= LAST && Math.abs(A.score[1] - A.score[2]) <= WITHIN));

  function endgame(A, feed, cfg, u, codes) {
    const o = 3 - u, ft = cfg.ft || {}, cl = (cfg.cl || {})[codes[o]] || null;
    const P = Object.values(A.players).map(p => {
      const s = ft[p.pid] || [0, 0], m = s[0] + p.ftm, a = s[1] + p.fta;
      return { ...p, m, a, est: (m + K * LG_FT) / (a + K), clutch: (cl && cl.p[p.pid]) || [0, 0], late: [0, 0] };
    });
    const by = {}; for (const p of P) by[p.sid] = p;
    for (const x of feed.OnlinePlays || []) {              // shots today since the start of Q4
      if (x.PlayPeriod < 4 || ![2, 3, 5, 6].includes(x.PlayTypeID) || !by[x.StartID]) continue;
      if (A.period === x.PlayPeriod ? x.PlaySecond > A.sec : x.PlayPeriod > A.period) continue;
      by[x.StartID].late[1]++; if (x.PlayTypeID < 4) by[x.StartID].late[0]++;
    }
    const floor = n => P.filter(p => p.n === n && p.onCourt).sort((x, y) => x.est - y.est);
    const tf = n => A.teamFouls[`${n}:4`] || 0;
    return { margin: A.score[u] - A.score[o], toGive: n => Math.max(0, 4 - tf(n)), theirs: floor(o), ours: floor(u).reverse(),
      bench: P.filter(p => p.n === u && !p.onCourt && p.sec > 0 && p.pf < 5).sort((x, y) => y.est - x.est).slice(0, 3),
      games: cl ? cl.n : 0,
      shooters: P.filter(p => p.n === o && p.pf < 5 && (p.clutch[1] || p.late[1])).sort((x, y) => y.clutch[1] + y.late[1] - x.clutch[1] - x.late[1] || y.pts - x.pts).slice(0, 3) };
  }

  root.endgame = endgame; root.endgameActive = active;
  if (typeof module !== "undefined") module.exports = { endgame, active };
})(typeof window !== "undefined" ? window : globalThis);
