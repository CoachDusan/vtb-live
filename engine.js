/* Live game engine: reads the VTB League's public game feed (org.infobasket.su /Widget/GetOnline/<id>)
   and computes what the board shows. Same rules as the scouting scripts it was ported from:
   play codes 1/2/3 made FT/2/3, 4/5/6 missed, 10-20 turnovers, 21/22 period start/end, 23 timeout,
   8/9 player in/out, 28 rebound (parent = the missed shot), 40/41/42/141/142/241/242 player fouls
   that count as team fouls. PlaySecond = tenths of a second from the start of the period.
   25/26/27 assist/steal/block, 50-54 foul drawn (tags under the shot, turnover or foul).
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
    // inside one second the order of entry (PlayID) is the real one: a sub between a foul and its free throws counts
    // before them (PlaySortOrder only orders the tags under one play). Period start first, period end and its subs last.
    const oid = p => ((p.PlayTypeID === 8 || p.PlayTypeID === 9) && p.ParentPlayID != null ? p.ParentPlayID + 0.5 : p.PlayID);
    const rank = p => (p.PlayTypeID === 21 ? -1 : p.PlayTypeID === 22 ? 1 : p.PlayTypeID === 9 && p.PlaySecond >= plen(p.PlayPeriod) ? 2 : 0);
    all.sort((a, b) => a.PlayPeriod - b.PlayPeriod || a.PlaySecond - b.PlaySecond || rank(a) - rank(b) || oid(a) - oid(b) || a.PlayID - b.PlayID);
    if (limit != null) all = all.slice(0, limit);
    const byId = {}, kids = {};
    for (const p of all) {
      byId[p.PlayID] = p;
      if (p.ParentPlayID != null) (kids[p.ParentPlayID] = kids[p.ParentPlayID] || []).push(p.PlayTypeID);
    }
    // the pass tag (25) also sits on missed shots; an assist needs a made shot, or a foul that led to a made free throw
    const assisted = p => {
      const s = byId[p.ParentPlayID]; if (!s) return false;
      if (s.PlayTypeID === 2 || s.PlayTypeID === 3) return true;
      return s.PlayTypeID >= 40 && all.some(x => x.PlayTypeID === 1 && x.PlayPeriod === s.PlayPeriod && x.PlaySecond === s.PlaySecond && teamOf(x) === teamOf(p));
    };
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
    // who brings what: per player, and per pair of opponents while both were on the floor
    const P = {}, pairs = {};
    const stat0 = () => ({ pts: 0, fgm: 0, fga: 0, tpm: 0, tpa: 0, ftm: 0, fta: 0, ast: 0, oreb: 0, dreb: 0, stl: 0, blk: 0, tov: 0, pf: 0, fd: 0 });
    const pl = sid => (P[sid] = P[sid] || { sid, n: teamOf({ StartID: sid }), sec: 0, pm: 0, inAt: null, outAt: null, ...stat0() });
    const pair = (n, sid, opp) => {
      const k = n === 1 ? `${sid}|${opp}` : `${opp}|${sid}`;
      return (pairs[k] = pairs[k] || { sec: 0, m: 0, 1: stat0(), 2: stat0() });     // m = home minus away
    };
    const give = (p, key, v = 1) => {
      if (kindOf(p) !== 1) return;
      const n = teamOf(p); if (n !== 1 && n !== 2) return;
      pl(p.StartID)[key] += v;
      if (on[n].has(p.StartID)) for (const o of on[3 - n].keys()) pair(n, p.StartID, o)[n][key] += v;
    };
    // where the points come from: every possession, shot, free throw and turnover with both fives on the floor.
    // One source per point, first that fits: second chance, after a turnover, free throws, fast break (field goal within
    // 8 s of a defensive rebound), at the rim (1.5 m), other twos, threes.
    const events = [], stints = [];
    const keys = () => ({ 1: [...on[1].keys()].sort().join(), 2: [...on[2].keys()].sort().join() });
    let how = "", since = 0, second = false, scoredAt = 0, offFoul = null;   // offFoul: an offensive foul gives the other team the ball
    const sourceOf = (p, n, v) => {
      const mine = offense === n;
      if (mine && second) return "second";
      if (mine && how === "tov") return "tov";
      if (v === 1) return "ft";
      if (mine && how === "dreb" && clock - since <= 8) return "fast";
      return v === 3 ? "three" : zoneOf(p, v);
    };
    const zoneOf = (p, v) => (v === 3 ? "three" : p.PlayX != null && p.PlayY != null && Math.hypot(p.PlayX, p.PlayY) <= 15 ? "rim" : "two");
    let clock = 0, lastFive = null;                      // game seconds; the five kept through the quarter breaks
    const advance = t => {
      const dt = t - clock; if (dt <= 0) return;
      stints.push({ t, dt, per: t <= 2400 ? Math.ceil(t / 600) : 4 + Math.ceil((t - 2400) / 300), on: keys() });
      for (const n of [1, 2]) for (const sid of on[n].keys()) pl(sid).sec += dt;
      for (const a of on[1].keys()) for (const b of on[2].keys()) pair(1, a, b).sec += dt;
      clock = t;
    };
    const newPoss = (n, per, why, at) => {
      if (!why && offFoul && offFoul.n === n) { why = "tov"; at = offFoul.t; }
      offFoul = null;
      offense = n; add(per, n, "poss"); how = why || ""; since = at == null ? clock : at; second = false;
      events.push({ k: "poss", n, t: clock, per, on: keys() });
    };

    for (const p of all) {
      const tp = p.PlayTypeID, n = teamOf(p), per = p.PlayPeriod;
      if (p.PlaySecond != null && per >= 1) advance(elapsed(per, p.PlaySecond));
      if (tp === 21) { offense = null; lastScore = null; period = per; sec = 0; started = true; continue; }
      if (tp === 22) { period = per; sec = plen(per); continue; }
      if (p.PlaySecond != null && per >= 1) { period = per; sec = p.PlaySecond; }
      if (tp === 8 && (n === 1 || n === 2)) {
        on[n].set(p.StartID, score[n] - score[3 - n]);
        const x = pl(p.StartID);                         // same stint across a quarter break, not across half-time
        if (x.outAt == null || x.outAt !== clock || clock === 1200) { x.inAt = clock; x.inDiff = score[n] - score[3 - n]; }
        x.outAt = null;
        for (const o of on[3 - n].keys()) {              // the stretch these two are now playing against each other
          const pr = pair(n, p.StartID, o);
          if (!pr.start || pr.endAt !== clock || clock === 1200) pr.start = { t: clock, m: pr.m, 1: pr[1].pts, 2: pr[2].pts };
        }
        continue;
      }
      if (tp === 9 && (n === 1 || n === 2)) {
        if (on[1].size === 5 && on[2].size === 5) lastFive = { 1: [...on[1]], 2: [...on[2]] };
        for (const o of on[3 - n].keys()) pair(n, p.StartID, o).endAt = clock;
        on[n].delete(p.StartID); pl(p.StartID).outAt = clock;
        continue;
      }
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
        give(p, "pf");
        log.push({ per, sec: p.PlaySecond, n, txt: `Foul ${nm(p.StartID)} (${pfoul[p.StartID]})` });
        continue;
      }
      if (n !== 1 && n !== 2) continue;
      if (tp === 25 || tp === 26 || tp === 27) { if (tp !== 25 || assisted(p)) give(p, tp === 25 ? "ast" : tp === 26 ? "stl" : "blk"); continue; }
      if (tp === 47) { add(per, n, "tov"); give(p, "tov"); events.push({ k: "tov", n, t: clock, per, sid: p.StartID, on: keys() }); offFoul = { n: 3 - n, t: clock }; continue; }           // offensive foul = turnover in the box score
      if (tp >= 50 && tp <= 54) { give(p, "fd"); continue; }
      const child = p.ParentPlayID != null;
      if (child && !(tp in PTS) && !(tp in MISS) && !isTO(tp) && tp !== 28) continue;
      if (isTO(tp)) {
        if (offense !== n) newPoss(n, per);
        add(per, n, "tov"); give(p, "tov");
        events.push({ k: "tov", n, t: clock, per, sid: kindOf(p) === 1 ? p.StartID : null, on: keys() });
        newPoss(3 - n, per, "tov");
        lastScore = null;
        log.push({ per, sec: p.PlaySecond, n, txt: `Turnover${kindOf(p) === 1 ? " " + nm(p.StartID) : ""}` });
        continue;
      }
      if (tp === 28) {
        const shot = byId[p.ParentPlayID];
        const shooter = shot ? teamOf(shot) : 0;
        const player = kindOf(p) === 1;                  // team rebounds are not counted, as on the box score
        if (shooter === n) { if (offense === n) second = true; if (player) { add(per, n, "oreb"); give(p, "oreb"); } }
        else { if (player) { add(per, n, "dreb"); give(p, "dreb"); } if (offense !== n) newPoss(n, per, "dreb"); }
        lastScore = null;
        continue;
      }
      if (tp in PTS || tp in MISS) {
        if (offense !== n) {
          if ((tp === 1 || tp === 4) && lastScore === n) { /* and-one: same trip */ }
          else newPoss(n, per, lastScore === 3 - n ? "score" : "", lastScore === 3 - n ? scoredAt : null);
        }
        const made = tp in PTS, v = made ? PTS[tp] : MISS[tp];
        events.push({ k: v === 1 ? "ft" : "fg", n, t: clock, per, sid: kindOf(p) === 1 ? p.StartID : null, v, pts: made ? v : 0, zone: v === 1 ? "ft" : zoneOf(p, v), src: sourceOf(p, n, v), on: keys() });
        give(p, v === 1 ? "fta" : "fga"); if (v === 3) give(p, "tpa");
        if (made) {
          give(p, v === 1 ? "ftm" : "fgm"); if (v === 3) give(p, "tpm");
          give(p, "pts", v);
          const s = n === 1 ? v : -v;
          for (const a of on[1].keys()) pl(a).pm += s;
          for (const b of on[2].keys()) pl(b).pm -= s;
          for (const a of on[1].keys()) for (const b of on[2].keys()) pair(1, a, b).m += s;
        }
        if (v === 1) { add(per, n, "fta"); if (made) add(per, n, "ftm"); }
        else {
          add(per, n, "fga"); if (made) add(per, n, "fgm");
          if (v === 3) { add(per, n, "tpa"); if (made) add(per, n, "tpm"); }
        }
        if (made) {
          add(per, n, "pts", v);
          score[n] += v;
          ppts[p.StartID] = (ppts[p.StartID] || 0) + v;
          lastScore = n; scoredAt = clock;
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
    // between quarters the feed takes everybody off: keep showing the five that finished the quarter
    const between = (on[1].size < 5 || on[2].size < 5) && !!lastFive && [600, 1200, 1800].concat(clock >= 2400 ? [clock] : []).includes(clock);
    if (between) for (const n of [1, 2]) on[n] = new Map(lastFive[n]);
    // everybody in the 12, with feed position and height
    const info = {};
    for (const t of feed.GameTeams || []) for (const x of t.Players || []) info[x.PersonID] = x;
    const players = {};
    for (const s of Object.values(starts)) {
      if (s.StartType !== 1 || (s.TeamNumber !== 1 && s.TeamNumber !== 2)) continue;
      const i = info[s.PersonID] || {}, x = pl(s.StartID);
      players[s.StartID] = { ...x, pid: s.PersonID, name: nm(s.StartID), num: s.DisplayNumber, pos: i.PosID || s.PosID || 3, h: i.Height || s.Height || 0,
        onCourt: on[s.TeamNumber].has(s.StartID), stint: x.inAt == null ? 0 : clock - x.inAt, rest: x.outAt == null ? null : clock - x.outAt };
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
    return { T, Q, score, period, sec, started, elapsed: elapsed(period, sec), five, players, pairs, between, clock, foulList, teamFouls, timeouts, runs, run, flow, log, events, stints,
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
