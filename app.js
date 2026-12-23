/* Live board. The game and the paper's targets come in the link after '#' (base64 JSON), which browsers never
   send to a server: { g: feed game id, h/a: team codes, hid/aid: feed team ids, us: our code (optional),
   line: home margin from the paper, sd: spread of the model's misses, pace: expected possessions,
   t: [{tm, s: efg|tov|orebp|fta, op: "<="|">=", v, fw: % of games the winner also wins this factor, fx: fixed}],
   r: 1 = replay a finished game }. */
{
  const E = window.LiveEngine;
  const FEED = id => `https://org.infobasket.su/Widget/GetOnline/${id}?format=json&lang=en`;
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const f1 = x => (x == null ? "–" : x.toFixed(1));
  const SNAME = { efg: "eFG%", tov: "turnovers", orebp: "OREB%", fta: "FT attempts", oreb: "offensive rebounds" };

  let cfg = null;
  try {
    const h = location.hash.slice(1);
    if (h) cfg = JSON.parse(decodeURIComponent(escape(atob(h.replace(/-/g, "+").replace(/_/g, "/")))));
  } catch (e) { cfg = null; }

  let feed = null, A = null, view = "board", lastOk = 0, fails = 0, replayAt = null, playing = null;

  function clockText(per, sec) {
    const left = Math.max(0, Math.round((E.plen(per) - sec) / 10));
    return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  }
  const perName = per => (per <= 4 ? `Q${per}` : `OT${per - 4}`);

  function teamNo(code) {               // our code -> feed team number (1 = home)
    if (!A) return code === cfg.h ? 1 : 2;
    for (const n of [1, 2]) if (A.teamId[n] === (code === cfg.h ? cfg.hid : cfg.aid)) return n;
    return code === cfg.h ? 1 : 2;
  }

  // ---------- targets
  function useBox() {
    return !cfg.r && A.box[1] && A.box[2] && A.box[1].pts + A.box[2].pts === A.score[1] + A.score[2];
  }
  function totals(n) {
    const t = { ...A.T[n] };
    if (useBox()) Object.assign(t, { tov: A.box[n].tov, oreb: A.box[n].oreb, dreb: A.box[n].dreb });
    return t;
  }
  function target(t) {
    const n = teamNo(t.tm), me = totals(n), op = totals(3 - n);
    const el = Math.min(A.elapsed, 2400), early = el < 300;
    let x, show, cnt, margin, enough = !early;
    if (t.s === "efg") {
      x = E.efg(me); show = x == null ? "–" : `${f1(x)}%`;
      cnt = `FG ${me.fgm}/${me.fga} · 3P ${me.tpm}/${me.tpa}`; margin = 2; enough = enough && me.fga >= 10;
    } else if (t.s === "orebp") {
      const avail = me.oreb + op.dreb;
      x = avail ? (100 * me.oreb) / avail : null; show = x == null ? "–" : `${f1(x)}%`;
      const lim = t.op === "<=" ? `target allows ${Math.floor((t.v * avail) / 100)}` : `target needs ${Math.ceil((t.v * avail) / 100)}`;
      cnt = `${me.oreb} offensive rebounds of ${avail} missed shots · ${lim}`; margin = 3; enough = enough && avail >= 8;
    } else {
      const cur = me[t.s], proj = el > 0 ? (cur * 2400) / el : 0;
      x = proj; show = String(cur);
      cnt = A.final ? "final" : `on pace for ${Math.round(proj)}`; margin = Math.max(1, t.v * 0.1);
      if (A.final) x = cur;
    }
    let cls = "wait";
    if (x != null && (enough || A.final)) {
      const ok = t.op === "<=" ? x <= t.v : x >= t.v;
      const near = t.op === "<=" ? x <= t.v + margin : x >= t.v - margin;
      cls = ok ? "ok" : near ? "warn" : "bad";
    }
    const sign = t.op === "<=" ? "≤" : "≥";
    const v = t.s === "efg" || t.s === "orebp" ? `${t.v}%` : t.v;
    return `<div class="t ${cls}"><div class="lbl">${esc(t.tm)} ${SNAME[t.s]} ${sign} ${esc(v)}${t.fx ? " (fixed)" : ""}</div>
      <div class="val">${esc(show)}</div><div class="cnt">${esc(cnt)}</div>
      ${t.fw ? `<div class="fw">winner also wins it in ${t.fw}% of VTB games</div>` : ""}</div>`;
  }

  // ---------- win chance
  const usNo = () => (cfg.us ? teamNo(cfg.us) : 1);
  function winSeries() {
    const sd = cfg.sd || 13, line = cfg.line || 0, u = usNo();
    const pts = [{ t: 0, p: E.winHome(0, 0, line, sd, false) }];
    for (const f of A.flow) pts.push({ t: f.t, p: E.winHome(f.m, f.t, line, sd, false) });
    const now = E.winHome(A.score[1] - A.score[2], A.elapsed, line, sd, A.final);
    pts.push({ t: A.elapsed, p: now });
    return { now: u === 1 ? now : 1 - now, pts: pts.map(x => ({ t: x.t, p: u === 1 ? x.p : 1 - x.p })) };
  }
  function drawSpark(series) {
    const svg = $("spark"); if (!svg) return;
    const w = svg.clientWidth || 300, h = 70, T = Math.max(2400, A.elapsed);
    const X = t => (t / T) * w, Y = p => h - 4 - p * (h - 8);
    const d = series.pts.map((x, i) => `${i ? "L" : "M"}${X(x.t).toFixed(1)},${Y(x.p).toFixed(1)}`).join("");
    const q = [600, 1200, 1800].map(t => `<line x1="${X(t)}" x2="${X(t)}" y1="0" y2="${h}" stroke="currentColor" opacity=".15"/>`).join("");
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    svg.innerHTML = `${q}<line x1="0" x2="${w}" y1="${Y(.5)}" y2="${Y(.5)}" stroke="currentColor" opacity=".3" stroke-dasharray="4 4"/>
      <path d="${d}" fill="none" stroke="var(--home)" stroke-width="2.5"/>`;
  }

  // ---------- alerts
  function timeoutsLeft(n) {
    const per = A.period, used = p => A.timeouts.filter(x => x.n === n && p(x.per)).length;
    if (per <= 2) return 2 - used(p => p <= 2);
    if (per <= 4) {
      let left = 3 - used(p => p === 3 || p === 4);
      if (per === 4 && A.sec >= 4800) left = Math.min(left, 2 - A.timeouts.filter(x => x.n === n && x.per === 4 && x.sec >= 4800).length);
      return Math.max(0, left);
    }
    return 1 - used(p => p === per);
  }
  const troubleAt = per => (per === 1 ? 2 : per === 2 ? 3 : 4);
  function alerts() {
    const out = [], name = n => esc(A.teamName[n]);
    const r = A.run;
    if (r && r.pts >= 6 && !A.final) {
      out.push(`<span class="chip ${r.team === usNo() || !cfg.us ? "" : "bad"}">${name(r.team)} run ${r.pts}–0 since ${perName(r.from.per)} ${clockText(r.from.per, r.from.sec)}</span>`);
    }
    for (const n of [1, 2]) {
      const tf = A.teamFouls[`${n}:${Math.min(A.period, 4)}`] || 0;
      out.push(`<span class="chip ${tf >= 5 ? "bad" : tf === 4 ? "warn" : ""}">${name(n)} team fouls ${tf}${tf >= 5 ? " · in the penalty" : tf === 4 ? " · next = 2 FT" : ""}</span>`);
    }
    for (const n of [1, 2]) out.push(`<span class="chip">${name(n)} timeouts left ${timeoutsLeft(n)}</span>`);
    const lim = troubleAt(A.period);
    const tr = A.foulList.filter(p => p.fouls >= Math.min(lim, 5) || p.fouls >= 4).sort((a, b) => b.fouls - a.fouls);
    for (const p of tr) out.push(`<span class="chip ${p.fouls >= 4 ? "bad" : "warn"}">${name(p.n)} #${esc(p.num)} ${esc(p.name)}: ${p.fouls} fouls${p.fouls >= 5 ? " (out)" : ""}${p.onCourt ? " · on court" : ""}</span>`);
    return out.join("");
  }
  function fiveTable(n) {
    const rows = A.five[n].sort((a, b) => b.pm - a.pm).map(p =>
      `<tr><td>#${esc(p.num)} ${esc(p.name)}</td><td class="r ${p.fouls >= 4 ? "f4" : p.fouls >= troubleAt(A.period) ? "f3" : ""}">${p.fouls}</td>
       <td class="r">${p.pts}</td><td class="r ${p.pm > 0 ? "pos" : p.pm < 0 ? "neg" : ""}">${p.pm > 0 ? "+" : ""}${p.pm}</td></tr>`).join("");
    return `<table><tr><th>${esc(A.teamName[n])} on court</th><th class="r">PF</th><th class="r">Pts</th><th class="r">+/- since in</th></tr>${rows || `<tr><td colspan="4" class="empty">–</td></tr>`}</table>`;
  }

  // ---------- views
  function board() {
    const w = winSeries(), u = usNo();
    const who = cfg.us ? esc(A.teamName[u]) : esc(A.teamName[1]);
    const paper = cfg.line != null ? `Paper: ${esc(cfg.line > 0 ? cfg.h : cfg.a)} by ${Math.abs(cfg.line).toFixed(1)}` : "";
    const tg = (cfg.t || []).map(target).join("") || `<div class="empty">No targets in this link.</div>`;
    const last = A.log.slice(-6).reverse().map(l => `<div>${perName(l.per)} ${clockText(l.per, l.sec)} · <b>${esc(A.teamName[l.n])}</b> ${esc(l.txt)}${l.score ? ` · ${l.score[1]}–${l.score[2]}` : ""}</div>`).join("");
    const winCard = cfg.line == null ? "" : `
    <section class="card win"><div><div class="big">${Math.round(100 * w.now)}%</div><div class="who">${who} win chance</div></div>
      <div><svg id="spark" aria-label="Win chance over the game"></svg><div class="note">${paper} · moves with the score and the time left (our estimate, not a bookmaker's).</div></div></section>`;
    return winCard + `
    <section class="card"><h2>Targets${useBox() ? "" : " (play-by-play count)"}</h2><div class="tg">${tg}</div>
      <p class="note">Grey dashed = too early to read (first 5 min, under 10 shots or 8 missed shots). Turnovers and free throws: green/red by the pace for 40 minutes.</p></section>
    <section class="card"><h2>Watch</h2><div class="al">${alerts()}</div></section>
    <section class="grid2"><div class="card">${fiveTable(u)}</div><div class="card">${fiveTable(3 - u)}</div></section>
    <section class="card log"><h2>Last plays</h2>${last || `<div class="empty">No plays yet.</div>`}</section>`;
  }

  function breaks() {
    const per = Object.keys(A.Q).map(Number).sort((a, b) => a - b);
    const targ = {};
    for (const t of cfg.t || []) targ[`${teamNo(t.tm)}:${t.s}`] = t;
    const cell = (n, s, x, dig, quarterShare) => {
      const t = targ[`${n}:${s}`];
      if (x == null) return `<td class="r">–</td>`;
      let cls = "";
      if (t) { const v = quarterShare ? t.v / 4 : t.v; cls = (t.op === "<=" ? x <= v : x >= v) ? "pos" : "neg"; }
      return `<td class="r ${cls}">${x.toFixed(dig || 0)}</td>`;
    };
    const line = (lab, H, W, share) => `<tr><td>${lab}</td><td class="r hi">${H.pts}–${W.pts}</td>
        ${cell(1, "efg", E.efg(H), 1)}${cell(2, "efg", E.efg(W), 1)}${cell(1, "tov", H.tov, 0, share)}${cell(2, "tov", W.tov, 0, share)}
        ${cell(1, "orebp", E.orebp(H, W), 0)}${cell(2, "orebp", E.orebp(W, H), 0)}${cell(1, "fta", H.fta, 0, share)}${cell(2, "fta", W.fta, 0, share)}</tr>`;
    const rows = per.map(p => line(perName(p), A.Q[p][1], A.Q[p][2], true)).join("") + (per.length > 1 ? line("<b>Game</b>", A.T[1], A.T[2], false) : "");
    const h = esc(A.teamName[1]), a = esc(A.teamName[2]);
    const runs = A.runs.map(r => {
      const tos = A.timeouts.filter(t => E.elapsed(t.per, t.sec) >= E.elapsed(r.from.per, r.from.sec) && E.elapsed(t.per, t.sec) <= E.elapsed(r.to.per, r.to.sec));
      return `<tr><td>${esc(A.teamName[r.team])}</td><td class="r hi">${r.pts}–0</td><td>${perName(r.from.per)} ${clockText(r.from.per, r.from.sec)} → ${perName(r.to.per)} ${clockText(r.to.per, r.to.sec)}</td>
        <td>${r.fromScore[1]}–${r.fromScore[2]} → ${r.toScore[1]}–${r.toScore[2]}</td><td>${tos.map(t => esc(A.teamName[t.n])).join(", ") || "no timeout"}</td></tr>`;
    }).join("");
    const tos = A.timeouts.map(t => `<tr><td>${esc(A.teamName[t.n])}</td><td>${perName(t.per)} ${clockText(t.per, t.sec)}</td><td>${t.score[1]}–${t.score[2]}</td></tr>`).join("");
    const poss = (A.T[1].poss + A.T[2].poss) / 2, el = Math.min(A.elapsed, 2400);
    const expP = cfg.pace ? (cfg.pace * el) / 2400 : null;
    return `
    <section class="card"><h2>By quarter</h2><div class="scroll"><table>
      <tr><th></th><th class="r">Score</th><th class="r">eFG ${h}</th><th class="r">eFG ${a}</th><th class="r">TOV ${h}</th><th class="r">TOV ${a}</th>
      <th class="r">OREB% ${h}</th><th class="r">OREB% ${a}</th><th class="r">FTA ${h}</th><th class="r">FTA ${a}</th></tr>${rows}</table></div>
      <p class="note">Green/red = against the paper's target for that team (turnovers and free throws: a quarter of the game target). Play-by-play count: turnovers and rebounds run 1–2 a game under the official totals.</p></section>
    <section class="card"><h2>Pace</h2><div class="hi">${poss.toFixed(0)} possessions each so far${expP != null ? ` · paper expects ${expP.toFixed(0)} by now (${cfg.pace} a game)` : ""}</div></section>
    <section class="card"><h2>Runs of 6+ unanswered</h2><div class="scroll"><table><tr><th>Team</th><th class="r">Run</th><th>Clock</th><th>Score</th><th>Timeout inside</th></tr>${runs || `<tr><td colspan="5" class="empty">None yet.</td></tr>`}</table></div></section>
    <section class="card"><h2>Timeouts</h2><table><tr><th>Team</th><th>When</th><th>Score</th></tr>${tos || `<tr><td colspan="3" class="empty">None yet.</td></tr>`}</table></section>`;
  }

  function header() {
    const set = (id, n) => { const el = $(id); el.querySelector(".tm").textContent = A.teamName[n] || "–"; el.querySelector(".pt").textContent = A.score[n]; };
    set("hd-h", 1); set("hd-a", 2);
    $("clk").textContent = A.final ? "Final" : !A.started ? "Not started" : `${perName(A.period)} ${clockText(A.period, A.sec)}`;
  }

  function render() {
    if (!feed) return;
    A = E.analyse(feed, replayAt);
    if (cfg.r) A.final = replayAt >= (feed.OnlinePlays || []).length;
    header();
    const replay = cfg.r ? `<section class="card rp"><button id="rp-play">${playing ? "Pause" : "Play"}</button>
      <input type="range" id="rp-pos" min="0" max="${(feed.OnlinePlays || []).length}" value="${replayAt ?? 0}" aria-label="Replay position">
      <span class="note">Replay of a finished game</span></section>` : "";
    $("view").innerHTML = replay + (view === "board" ? board() : breaks());
    if (view === "board" && cfg.line != null) drawSpark(winSeries());
    if (cfg.r) {
      $("rp-play").onclick = () => { playing ? stop() : play(); render(); };
      $("rp-pos").oninput = e => { replayAt = +e.target.value; render(); };
    }
  }

  // ---------- feed
  async function poll() {
    if (document.hidden && !cfg.r) return schedule(5000);
    try {
      const r = await fetch(FEED(cfg.g), { cache: "no-store" });
      if (!r.ok) throw new Error(`feed answered ${r.status}`);
      feed = await r.json();
      lastOk = Date.now(); fails = 0; $("err").style.display = "none";
      render();
    } catch (e) {
      fails++;
      $("err").textContent = `No connection to the league feed (${fails}×): ${e.message}. Showing the last data.`;
      $("err").style.display = "block";
    }
    if (cfg.r) return;
    if (A && A.final) return;
    schedule(A && A.started ? 10000 : 60000);
  }
  let timer = null;
  const schedule = ms => { clearTimeout(timer); timer = setTimeout(poll, ms); };
  function tick() {
    const el = $("upd");
    if (cfg.r) { el.textContent = "replay"; return; }
    if (!lastOk) return;
    const s = Math.round((Date.now() - lastOk) / 1000);
    el.textContent = A && A.final ? "final · feed stopped" : `updated ${s} s ago`;
    el.className = "upd" + (s > 60 ? " dead" : s > 25 ? " late" : "");
  }
  function play() { playing = setInterval(() => { const n = (feed.OnlinePlays || []).length; replayAt = Math.min(n, (replayAt ?? 0) + 4); if (replayAt >= n) stop(); render(); }, 250); }
  function stop() { clearInterval(playing); playing = null; }

  for (const v of ["board", "breaks"]) $("tab-" + v).onclick = () => {
    view = v;
    for (const w of ["board", "breaks"]) $("tab-" + w).setAttribute("aria-pressed", String(w === v));
    render();
  };
  document.addEventListener("visibilitychange", () => { if (!document.hidden && !cfg.r) poll(); });
  window.addEventListener("resize", () => { if (A && view === "board" && cfg.line != null) drawSpark(winSeries()); });

  if (!cfg || !cfg.g) {
    $("view").innerHTML = `<div class="card">Open this page with a game link (the part after # carries the game and the paper's targets).</div>`;
    $("upd").textContent = "";
  } else {
    if (cfg.r) replayAt = 0;
    setInterval(tick, 1000);
    poll();
  }
}
