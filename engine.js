/* Live game engine: reads the VTB League's public game feed (org.infobasket.su /Widget/GetOnline/<id>)
   and computes what the board shows. Same rules as the scouting scripts it was ported from:
   play codes 1/2/3 made FT/2/3, 4/5/6 missed, 10-20 turnovers, 21/22 period start/end, 23 timeout,
   8/9 player in/out, 28 rebound (parent = the missed shot), 40/41/42/141/142/241/242 player fouls
   that count as team fouls. PlaySecond = tenths of a second from the start of the period.
   Possessions: classic count (an offensive rebound continues the possession). */
(function (root) {
  const PTS = { 1: 1, 2: 2, 3: 3 }, MISS = { 4: 1, 5: 2, 6: 3 };
  const isTO = tp => tp >= 10 && tp <= 20;
  const TEAM_FOUL = new Set([40, 41, 42, 141, 142, 241, 242]);
  const plen = per => (per <= 4 ? 6000 : 3000);
  const elapsed = (per, sec) => (per <= 4 ? (per - 1) * 600 : 2400 + (per - 5) * 300) + sec / 10;

  function blank() {
    return { pts: 0, fga: 0, fgm: 0, tpa: 0, tpm: 0, fta: 0, ftm: 0, tov: 0, oreb: 0, dreb: 0, poss: 0, fouls: 0 };
  }

  function analyse(feed, limit) {
    const starts = {};
    for (const s of feed.OnlineStarts || []) starts[s.StartID] = s;
    const teamOf = p => (starts[p.StartID] ? starts[p.StartID].TeamNumber : 0);
    const kindOf = p => (starts[p.StartID] ? starts[p.StartID].StartType : null);
    let all = (feed.OnlinePlays || []).filter(p => p.PlayTypeID !== 0 || p.PlayID !== 0);
    all.sort((a, b) => a.PlayPeriod - b.PlayPeriod || a.PlaySecond - b.PlaySecond || a.PlaySortOrder - b.PlaySortOrder || a.PlayID - b.PlayID);
    if (limit != null) all = all.slice(0, limit);
    const byId = {}, kids = {};
    for (const p of all) {
      byId[p.PlayID] = p;
      if (p.ParentPlayID != null) (kids[p.ParentPlayID] = kids[p.ParentPlayID] || []).push(p.PlayTypeID);
    }
    const names = {};
    for (const t of feed.GameTeams || []) for (const pl of t.Players || []) names[pl.PersonID] = pl.LastNameEn || pl.LastNameRu;
    const nm = sid => { const s = starts[sid]; return s ? (names[s.PersonID] || (s.PersonName1 || "").split(" ")[0]) : "?"; };
    const num = sid => (starts[sid] ? starts[sid].DisplayNumber : "");

    const T = { 1: blank(), 2: blank() }, Q = {};
    const q = (per, n) => { const k = Math.min(per, 5); Q[k] = Q[k] || { 1: blank(), 2: blank() }; return Q[k][n]; };
    const add = (per, n, key, v = 1) => { T[n][key] += v; q(per, n)[key] += v; };
    const score = { 1: 0, 2: 0 };
    let offense = null, last = null, lastScore = null, period = 1, sec = 0, started = false;
    const on = { 1: new Map(), 2: new Map() };          // StartID -> score diff (team minus opponent) when he came in
    const pfoul = {}, ppts = {}, timeouts = [], runs = [], flow = [];
    let run = { team: 0, pts: 0, from: null, fromScore: null };
    const teamFouls = {};                                // `${n}:${per>=4?4:per}` -> fouls in that quarter (OT counts with Q4)
    const log = [];
    const newPoss = (n, per) => { offense = n; add(per, n, "poss"); };

    for (const p of all) {
      const tp = p.PlayTypeID, n = teamOf(p), per = p.PlayPeriod;
      if (tp === 21) { offense = null; lastScore = null; period = per; sec = 0; started = true; continue; }
      if (tp === 22) { period = per; sec = plen(per); continue; }
      if (p.PlaySecond != null && per >= 1) { period = per; sec = p.PlaySecond; }
      if (tp === 8 && (n === 1 || n === 2)) { on[n].set(p.StartID, score[n] - score[3 - n]); continue; }
      if (tp === 9 && (n === 1 || n === 2)) { on[n].delete(p.StartID); continue; }
      if (tp === 23 && (n === 1 || n === 2)) {
        timeouts.push({ n, per, sec: p.PlaySecond, score: { ...score } });
        log.push({ per, sec: p.PlaySecond, n, txt: "Timeout" });
        continue;
      }
      if (TEAM_FOUL.has(tp) && (n === 1 || n === 2) && kindOf(p) === 1) {
        add(per, n, "fouls");
        const k = `${n}:${Math.min(per, 4)}`;
        teamFouls[k] = (teamFouls[k] || 0) + 1;
        pfoul[p.StartID] = (pfoul[p.StartID] || 0) + 1;
        log.push({ per, sec: p.PlaySecond, n, txt: `Foul ${nm(p.StartID)} (${pfoul[p.StartID]})` });
        continue;
      }
      if (n !== 1 && n !== 2) continue;
      const child = p.ParentPlayID != null;
      if (child && !(tp in PTS) && !(tp in MISS) && !isTO(tp) && tp !== 28) continue;
      if (isTO(tp)) {
        if (offense !== n) newPoss(n, per);
        add(per, n, "tov");
        newPoss(3 - n, per);
        lastScore = null;
        log.push({ per, sec: p.PlaySecond, n, txt: `Turnover${kindOf(p) === 1 ? " " + nm(p.StartID) : ""}` });
        continue;
      }
      if (tp === 28) {
        const shot = byId[p.ParentPlayID];
        const shooter = shot ? teamOf(shot) : 0;
        const player = kindOf(p) === 1;                  // team rebounds are not counted, as on the box score
        if (shooter === n) { if (player) add(per, n, "oreb"); }
        else { if (player) add(per, n, "dreb"); if (offense !== n) newPoss(n, per); }
        lastScore = null;
        continue;
      }
      if (tp in PTS || tp in MISS) {
        if (offense !== n) {
          if ((tp === 1 || tp === 4) && lastScore === n) { /* and-one: same trip */ }
          else newPoss(n, per);
        }
        const made = tp in PTS, v = made ? PTS[tp] : MISS[tp];
        if (v === 1) { add(per, n, "fta"); if (made) add(per, n, "ftm"); }
        else {
          add(per, n, "fga"); if (made) add(per, n, "fgm");
          if (v === 3) { add(per, n, "tpa"); if (made) add(per, n, "tpm"); }
        }
        if (made) {
          add(per, n, "pts", v);
          score[n] += v;
          ppts[p.StartID] = (ppts[p.StartID] || 0) + v;
          lastScore = n;
          if (run.team === n) run.pts += v;
          else run = { team: n, pts: v, from: { per, sec: p.PlaySecond }, fromScore: { 1: score[1] - (n === 1 ? v : 0), 2: score[2] - (n === 2 ? v : 0) } };
          run.to = { per, sec: p.PlaySecond }; run.toScore = { ...score };
          if (run.pts >= 6) {
            const lastRun = runs[runs.length - 1];
            if (lastRun && lastRun.id === run.from) Object.assign(lastRun, { pts: run.pts, to: run.to, toScore: run.toScore });
            else runs.push({ id: run.from, team: n, pts: run.pts, from: run.from, to: run.to, fromScore: run.fromScore, toScore: run.toScore });
          }
          flow.push({ t: elapsed(per, p.PlaySecond), m: score[1] - score[2] });
          log.push({ per, sec: p.PlaySecond, n, txt: `${nm(p.StartID)} +${v}`, score: { ...score } });
        } else if (v > 1) lastScore = null;
        continue;
      }
    }
    // the five on the floor now, with +/- since each came in
    const five = {};
    for (const n of [1, 2]) {
      five[n] = [...on[n].entries()].map(([sid, d0]) => ({
        sid, name: nm(sid), num: num(sid), fouls: pfoul[sid] || 0, pts: ppts[sid] || 0,
        pm: score[n] - score[3 - n] - d0,
      }));
    }
    const foulList = Object.entries(pfoul).map(([sid, f]) => ({ sid: +sid, n: teamOf({ StartID: +sid }), name: nm(+sid), num: num(+sid), fouls: f,
      onCourt: on[1].has(+sid) || on[2].has(+sid) }));
    const teamName = {};
    for (const t of feed.GameTeams || []) teamName[t.TeamNumber] = t.TeamName ? (t.TeamName.CompTeamShortNameEn || t.TeamName.CompTeamNameEn) : "";
    const teamId = {};
    for (const t of feed.GameTeams || []) teamId[t.TeamNumber] = t.TeamName ? t.TeamName.TeamID : t.TeamID;
    // official team totals (GameTeams): the play-by-play misses 1-2 turnovers and rebounds a game against them,
    // so the targets use these when they agree with the play-by-play score (checked on 158 team-games)
    const box = {};
    for (const t of feed.GameTeams || []) box[t.TeamNumber] = { pts: t.Score, tov: (t.Turnover || 0) + (t.TeamTurnover || 0),
      oreb: t.OffRebound || 0, dreb: t.DefRebound || 0, fta: t.Shot1 || 0, fga: (t.Shot2 || 0) + (t.Shot3 || 0),
      fgm: (t.Goal2 || 0) + (t.Goal3 || 0), tpm: t.Goal3 || 0 };
    const lastEntry = all.reduce((m, p) => (p.SysClientLastChanged && p.SysClientLastChanged > m ? p.SysClientLastChanged : m), "");
    return { T, Q, score, period, sec, started, elapsed: elapsed(period, sec), five, foulList, teamFouls, timeouts, runs, run, flow, log,
             box, teamName, teamId, lastEntry, nPlays: all.length, final: feed.GameStatus === 1 && !feed.IsOnline };
  }

  // derived numbers
  const efg = t => (t.fga ? (100 * (t.fgm + 0.5 * t.tpm)) / t.fga : null);
  const orebp = (t, o) => (t.oreb + o.dreb ? (100 * t.oreb) / (t.oreb + o.dreb) : null);
  const ftr = t => (t.fga ? (100 * t.fta) / t.fga : null);
  const tovp = t => (t.poss ? (100 * t.tov) / t.poss : null);

  function phi(z) { // normal curve
    const t = 1 / (1 + 0.2316419 * Math.abs(z));
    const d = 0.3989423 * Math.exp((-z * z) / 2);
    const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return z > 0 ? 1 - p : p;
  }
  /* Win chance for the home team: the paper's line is spread over the game (what is left of it still to come),
     the spread of outcomes shrinks with the time left (sd x sqrt(share left)). */
  function winHome(margin, el, line, sd, final) {
    const total = el <= 2400 ? 2400 : 2400 + Math.ceil((el - 2400) / 300) * 300;   // regulation, or the end of the overtime being played
    const left = Math.max(0, total - el);
    if (final || left <= 0) return margin > 0 ? 1 : margin < 0 ? 0 : 0.5;
    const share = left / 2400;
    const exp = margin + line * share, s = sd * Math.sqrt(share);
    return phi(exp / s);
  }

  root.LiveEngine = { analyse, efg, orebp, ftr, tovp, winHome, elapsed, plen };
  if (typeof module !== "undefined") module.exports = root.LiveEngine;
})(typeof window !== "undefined" ? window : globalThis);
