/* Half-time card: up to three things that hurt, up to three that work, and the fouls.
   Every factor of both teams is turned into points for "us" against a league-average half with the same number of
   shots, possessions and rebounds, so they can be compared; the three biggest minuses and pluses are shown.
   LG = league averages, all games of 2026/27 to 27 Dec 2026 (106 games). On the same games a first-half factor says
   little about the second half (correlation: threes -0.03, offensive rebounds 0.05, twos 0.11, turnovers 0.13,
   free throws 0.21), so the card describes the half and never predicts. */
(function (root) {
  const LG = { p2: 0.516, p3: 0.343, tov: 0.182, oreb: 0.314, ftr: 0.318, ft: 0.746, ppp: 1.109 };
  const MIN = 1, BIG = 3, TOP = 3;                        // points: under MIN not shown, under BIG shown paler (small)

  function halftime(E, feed, u) {
    const plays = (feed.OnlinePlays || []).filter(p => p.PlayPeriod <= 2);
    const H = E.analyse({ ...feed, OnlinePlays: plays });
    const team = {}, rim = { 1: [0, 0], 2: [0, 0] };
    for (const s of feed.OnlineStarts || []) team[s.StartID] = s.TeamNumber;
    for (const p of plays) {                              // at the rim = within 1.5 m (coordinates in decimetres)
      if ((p.PlayTypeID !== 2 && p.PlayTypeID !== 5) || p.PlayX == null || p.PlayY == null || Math.hypot(p.PlayX, p.PlayY) > 15) continue;
      const r = rim[team[p.StartID]]; if (!r) continue;
      r[1]++; if (p.PlayTypeID === 2) r[0]++;
    }
    const list = n => Object.values(H.players).filter(p => p.n === n);
    const top = (n, f) => list(n).filter(p => f(p) > 0).sort((a, b) => f(b) - f(a) || a.sec - b.sec)[0] || null;
    const items = [];
    for (const n of [1, 2]) {
      const t = H.T[n], o = H.T[3 - n], s = n === u ? 1 : -1;
      const twoA = t.fga - t.tpa, twoM = t.fgm - t.tpm, avail = t.oreb + o.dreb;
      // under average: shooting names who missed most, a low count (turnovers, rebounds) or few free-throw points names nobody
      const add = (k, pts, x) => items.push({ k, n, pts: s * pts, low: k === "tov" ? pts > 0 : pts < 0, ...x });
      const shots = (d, m, a) => top(n, d < 0 ? p => a(p) - m(p) : m);
      const d2 = 2 * (twoM - LG.p2 * twoA), d3 = 3 * (t.tpm - LG.p3 * t.tpa);
      add("two", d2, { m: twoM, a: twoA, rim: rim[n], who: shots(d2, p => p.fgm - p.tpm, p => p.fga - p.tpa) });
      add("three", d3, { m: t.tpm, a: t.tpa, who: shots(d3, p => p.tpm, p => p.tpa) });
      add("tov", -LG.ppp * (t.tov - LG.tov * t.poss), { m: t.tov, a: t.poss, who: top(n, p => p.tov) });
      add("oreb", LG.ppp * (t.oreb - LG.oreb * avail), { m: t.oreb, a: avail, who: top(n, p => p.oreb) });
      add("fta", t.ftm - LG.ft * LG.ftr * t.fga, { m: t.ftm, a: t.fta, who: top(n, p => p.fta) });
    }
    items.sort((a, b) => a.pts - b.pts);
    for (const x of items) x.small = Math.round(Math.abs(x.pts)) < BIG;
    const fouls = (n, f) => list(n).filter(p => f(p.pf)).sort((a, b) => b.pf - a.pf || b.sec - a.sec);
    return { score: H.score, items, hurts: items.filter(x => x.pts <= -MIN).slice(0, TOP), works: items.filter(x => x.pts >= MIN).reverse().slice(0, TOP),
      protect: fouls(u, x => x >= 3), watch: fouls(u, x => x === 2), attack: fouls(3 - u, x => x >= 3) };
  }

  root.halftime = halftime;
  if (typeof module !== "undefined") module.exports = { halftime };
})(typeof window !== "undefined" ? window : globalThis);
