/* Live board. The game and the paper's targets come in the link after '#' (base64 JSON), which browsers never
   send to a server: { g: feed game id, h/a: team codes, hid/aid: feed team ids, us: our code (optional),
   line: home margin from the paper, sd: spread of the model's misses, pace: expected possessions,
   pos: { feed person id: 1-5 } where a coach's position differs from the league's,
   t: [{tm, s: efg|tov|orebp|fta, op: "<="|">=", v, fw: % of games the winner also wins this factor, fx: fixed}],
   ft, cl: season free throws and close-game shots per player, for the end-of-game card (see endgame.js),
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

  let feed = null, A = null, view = "match", lastOk = 0, fails = 0, replayAt = null, playing = null;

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
    if (A.between && A.period < 4) out.push(`<span class="chip">Team fouls start from 0</span>`);
    else for (const n of [1, 2]) {                       // their penalty is good for us (green), ours is not (red)
      const tf = A.teamFouls[`${n}:${Math.min(A.period, 4)}`] || 0, theirs = cfg.us && n !== usNo();
      out.push(`<span class="chip ${tf >= 5 ? (theirs ? "good" : "bad") : tf === 4 ? "warn" : ""}">${name(n)} team fouls ${tf}${tf >= 4 ? (theirs ? " · next foul: we shoot 2" : cfg.us ? " · next foul: they shoot 2" : " · next = 2 FT") : ""}</span>`);
    }
    for (const n of [1, 2]) out.push(`<span class="chip">${name(n)} timeouts left ${timeoutsLeft(n)}</span>`);
    const lim = troubleAt(A.period);
    const tr = A.foulList.filter(p => p.fouls >= Math.min(lim, 5) || p.fouls >= 4).sort((a, b) => b.fouls - a.fouls);
    for (const p of tr) out.push(`<span class="chip ${p.fouls >= 4 ? "bad" : "warn"}">${name(p.n)} #${esc(p.num)} ${esc(p.name)}: ${p.fouls} fouls${p.fouls >= 5 ? " (out)" : ""}${p.onCourt ? " · on court" : ""}</span>`);
    return out.join("");
  }

  // ---------- matchups: who plays whom at C, PF and PG, and what each brings
  const SLOTS = [["C", "Centre", [5, 4]], ["PF", "Power forward", [4, 5]], ["PG", "Point guard", [1]]];
  const SIGNAL = { stretch: 240, margin: -5, oppPts: 6, stint: 480 };      // when a matchup is worth a look (seconds, points)
  const pinKey = () => `pins:${cfg.g}`;
  let pins = {}, picker = null;                          // pins[`${team}:${slot}`] = { sid, inAt }: holds while he stays on the floor
  try { pins = JSON.parse(localStorage.getItem(pinKey())) || {}; } catch (e) { pins = {}; }
  const savePins = () => { try { localStorage.setItem(pinKey(), JSON.stringify(pins)); } catch (e) { /* private mode */ } };
  const posOf = p => (cfg.pos && cfg.pos[p.pid]) || p.pos;
  const mmss = s => `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, "0")}`;
  const sgn = x => `<span class="${x > 0 ? "pos" : x < 0 ? "neg" : ""}">${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x)}</span>`;
  const foulCls = f => (f >= 4 ? "f4" : f >= troubleAt(A.period) ? "f3" : "");
  const list = n => Object.values(A.players).filter(p => p.n === n);

  function slotsOf(n) {
    const five = list(n).filter(p => p.onCourt), out = {};
    let left = [...five];
    for (const [s] of SLOTS) {
      const pin = pins[`${n}:${s}`], p = pin && left.find(x => x.sid === pin.sid && x.inAt === pin.inAt);
      if (p) { out[s] = p; left = left.filter(x => x !== p); }
    }
    const take = (s, cmp) => { if (out[s] || !left.length) return; left.sort(cmp); out[s] = left.shift(); };
    const big = (a, b) => posOf(b) - posOf(a) || b.h - a.h;
    take("C", big);
    take("PG", (a, b) => posOf(a) - posOf(b) || a.h - b.h);
    take("PF", big);
    return out;
  }
  function pairOf(a, b, u) {                             // a = ours, b = theirs; margin from our side
    const r = A.pairs[u === 1 ? `${a.sid}|${b.sid}` : `${b.sid}|${a.sid}`];
    if (!r || !r.sec) return null;
    const f = u === 1 ? 1 : -1, s = r.start;
    return { sec: r.sec, m: f * r.m, me: r[u], op: r[3 - u],
      cur: s && a.onCourt && b.onCourt ? { sec: A.clock - s.t, m: f * (r.m - s.m), op: r[3 - u].pts - s[3 - u] } : null };
  }
  const bits = x => [`${x.pts} pts`, `${x.oreb + x.dreb} reb`, x.ast ? `${x.ast} ast` : "", x.stl ? `${x.stl} stl` : "", x.blk ? `${x.blk} blk` : "", x.tov ? `${x.tov} to` : "", x.fd ? `${x.fd} fouls drawn` : ""].filter(Boolean).join(" · ");
  function reasons(a, b, pr, whole) {
    const out = [];
    if (A.final) return out;
    if (a.pf >= troubleAt(A.period)) out.push(`${esc(a.name)} has ${a.pf} fouls`);
    const c = pr && pr.cur;
    if (!whole && losing(c)) out.push(`−${Math.abs(c.m)} in the last ${mmss(c.sec)} together`);
    if (c && c.sec >= SIGNAL.stretch && c.op >= SIGNAL.oppPts) out.push(`${esc(b.name)} scored ${c.op} in that stretch`);
    if (a.stint >= SIGNAL.stint && !(A.period >= 4 && A.clock >= 2100)) out.push(`${esc(a.name)} on for ${mmss(a.stint)} without a rest`);
    return out;
  }
  const losing = c => c && c.sec >= SIGNAL.stretch && c.m <= SIGNAL.margin;
  function side(p, n, s) {
    return `<div class="side"><button class="who" data-pick="${n}:${s}" aria-expanded="${picker === `${n}:${s}`}">#${esc(p.num)} ${esc(p.name)} <span aria-hidden="true">▾</span></button>
      <div class="cnt"><span class="${foulCls(p.pf)}">${p.pf} fouls</span> · on for ${mmss(p.stint)} · ${mmss(p.sec)} min</div></div>`;
  }
  function pickRow(n, s, cur) {
    if (picker !== `${n}:${s}`) return "";
    return `<div class="pick"><span class="note">Who is ${esc(A.teamName[n])}'s ${s} now?</span>${list(n).filter(p => p.onCourt).map(p =>
      `<button data-pin="${n}:${s}:${p.sid}" aria-pressed="${p === cur}">#${esc(p.num)} ${esc(p.name)}</button>`).join("")}
      ${pins[`${n}:${s}`] ? `<button data-pin="${n}:${s}:auto">Automatic</button>` : ""}</div>`;
  }
  function matchCard([s, label, benchPos], us, them, u, whole) {
    const a = us[s], b = them[s];
    if (!a || !b) return "";
    const pr = pairOf(a, b, u), why = reasons(a, b, pr, whole);
    const bench = list(u).filter(p => !p.onCourt && benchPos.includes(posOf(p)))
      .sort((x, y) => benchPos.indexOf(posOf(x)) - benchPos.indexOf(posOf(y)) || y.sec - x.sec).slice(0, 3);
    const rows = bench.map(p => {
      const q = pairOf(p, b, u);
      return `<tr><td>#${esc(p.num)} ${esc(p.name)}</td><td class="r ${foulCls(p.pf)}">${p.pf}${p.pf >= 5 ? " out" : ""}</td>
        <td class="r">${p.rest == null ? "not in yet" : mmss(p.rest)}</td><td class="r">${p.pts}</td><td class="r">${q ? `${sgn(q.m)} in ${mmss(q.sec)}` : "–"}</td></tr>`;
    }).join("");
    return `<section class="card duel ${why.length ? "look" : ""}"><h2>${label}</h2>
      <div class="vs">${side(a, u, s)}<span class="v">vs</span>${side(b, 3 - u, s)}</div>
      ${pickRow(u, s, a)}${pickRow(3 - u, s, b)}
      ${pr ? `<div class="tog"><div class="big">${sgn(pr.m)}</div><div>in ${mmss(pr.sec)} together${pr.cur && pr.cur.sec < pr.sec ? `<br>${sgn(pr.cur.m)} in this stretch (${mmss(pr.cur.sec)})` : ""}</div></div>
        <div class="cnt"><b>${esc(a.name)}</b> ${bits(pr.me)}</div><div class="cnt"><b>${esc(b.name)}</b> ${bits(pr.op)}</div>` : `<div class="cnt">Just on the floor together.</div>`}
      ${why.length ? `<div class="why"><b>Look at this:</b> ${why.join("; ")}</div>` : ""}
      <table class="bench"><tr><th>Bench</th><th class="r">PF</th><th class="r">Rest</th><th class="r">Pts</th><th class="r">vs ${esc(b.name)}</th></tr>${rows || `<tr><td colspan="5" class="empty">Nobody at this position.</td></tr>`}</table></section>`;
  }
  function bringTable(n, bench) {
    const row = p => `<tr class="${p.onCourt ? "" : "off"}"><td>#${esc(p.num)} ${esc(p.name)}</td><td class="r">${mmss(p.sec)}</td><td class="r ${foulCls(p.pf)}">${p.pf}</td>
      <td class="r hi">${p.pts}</td><td class="r">${p.fgm}/${p.fga}</td><td class="r">${p.tpm}/${p.tpa}</td><td class="r">${p.ftm}/${p.fta}</td><td class="r">${p.dreb}+${p.oreb}</td>
      <td class="r">${p.ast}</td><td class="r">${p.tov}</td><td class="r">${p.stl}</td><td class="r">${p.blk}</td><td class="r">${p.fd}</td><td class="r">${sgn(p.pm)}</td></tr>`;
    const by = (a, b) => posOf(a) - posOf(b) || b.sec - a.sec;
    const all = list(n), on = all.filter(p => p.onCourt).sort(by), off = bench ? all.filter(p => !p.onCourt && p.sec > 0).sort(by) : [];
    return `<div class="scroll"><table class="bring"><tr><th>${esc(A.teamName[n])}</th><th class="r">Min</th><th class="r">PF</th><th class="r">Pts</th><th class="r">FG</th><th class="r">3P</th><th class="r">FT</th><th class="r">Reb D+O</th>
      <th class="r">Ast</th><th class="r">TO</th><th class="r">Stl</th><th class="r">Blk</th><th class="r">Drawn</th><th class="r">+/−</th></tr>${on.map(row).join("")}${off.length ? `<tr><th colspan="14">Bench</th></tr>${off.map(row).join("")}` : ""}</table></div>`;
  }
  function attack(u) {
    const o = 3 - u, tf = A.between && A.period < 4 ? 0 : A.teamFouls[`${o}:${Math.min(A.period, 4)}`] || 0;
    const p = list(o).filter(x => x.onCourt && x.pf >= troubleAt(A.period)).sort((a, b) => b.pf - a.pf);
    if (A.final || !p.length) return "";
    return `<div class="go"><b>Attack:</b> ${p.map(x => `#${esc(x.num)} ${esc(x.name)} (${x.pf} fouls)`).join(", ")}${tf >= 4 ? ` · ${esc(A.teamName[o])}: next foul is 2 free throws` : ""}</div>`;
  }
  function match() {
    const u = usNo(), us = slotsOf(u), them = slotsOf(3 - u);
    // the same stretch in all three matchups is the whole group's, not one player's: say it once, on top
    const cur = SLOTS.map(([s]) => { const q = us[s] && them[s] && pairOf(us[s], them[s], u); return q && q.cur; });
    const whole = !A.final && cur.every(c => losing(c) && c.sec === cur[0].sec) ? cur[0] : null;
    const cards = SLOTS.map(s => matchCard(s, us, them, u, whole)).join("");
    return `${atHalf() ? halfCard() : ""}${endCard()}<section class="card">${A.between && !A.final ? `<p class="note top">Break: showing the fives that finished ${perName(A.sec === 0 ? A.period - 1 : A.period)}.</p>` : ""}<div class="al">${alerts()}</div>${whole ? `<div class="why"><b>The whole group:</b> −${Math.abs(whole.m)} in the last ${mmss(whole.sec)}</div>` : ""}${attack(u)}</section>
    ${cards ? `<div class="duels">${cards}</div>` : `<section class="card empty">The matchups appear when both fives are on the floor.</section>`}
    <section class="card"><h2>Who brings what</h2>${bringTable(u, true)}${bringTable(3 - u, false)}</section>
    <p class="note">Matchup = both on the floor at the same time. The feed does not know who guards whom, and the score belongs to all ten players. Tap a name to change who plays the position; the change holds until he is subbed out.</p>`;
  }

  // ---------- half-time: three things that hurt, three that work, fouls
  const atHalf = () => A.between && A.clock === 1200 && !A.final;
  function halfCard() {
    if (!atHalf() && A.period < 3) return "";
    const u = usNo(), h = window.halftime(E, feed, u);
    const who = p => `#${esc(p.num)} ${esc(p.name)}`;
    const say = x => {
      const t = esc(A.teamName[x.n]), w = x.who, only = x.low ? "only " : "";
      if (x.k === "two") return `<b>${t} 2-point shots: ${x.m}/${x.a}</b>${x.rim[1] ? `, ${x.rim[0]}/${x.rim[1]} at the rim` : ""}.${w ? ` ${x.low ? "Most misses" : "Most"}: ${who(w)} ${w.fgm - w.tpm}/${w.fga - w.tpa}.` : ""}`;
      if (x.k === "three") return `<b>${t} threes: ${x.m}/${x.a}</b>.${w ? ` ${x.low ? "Most misses" : "Most"}: ${who(w)} ${w.tpm}/${w.tpa}.` : ""}`;
      if (x.k === "tov") return `<b>${t} turnovers: ${only}${x.m}</b> in ${x.a} possessions.${w && !only ? ` Most: ${who(w)} ${w.tov}.` : ""}`;
      if (x.k === "oreb") return `<b>${t} offensive rebounds: ${only}${x.m}</b> of ${x.a} missed shots.${w && !only ? ` Most: ${who(w)} ${w.oreb}.` : ""}`;
      return `<b>${t} free throws: ${x.m}/${x.a}</b>.${w && !only ? ` Most: ${who(w)} ${w.ftm}/${w.fta}.` : ""}`;
    };
    const one = x => `<div class="hi3 ${x.small ? "small" : ""}">${say(x)} <span class="hp">${x.pts > 0 ? "+" : "−"}${Math.abs(x.pts).toFixed(0)} pts</span></div>`;
    const row = (cls, lab, xs) => `<div class="hs ${xs.length ? cls : ""}"><div class="hl">${lab}</div><div>${xs.map(one).join("") || "Nothing: every factor is about average."}</div></div>`;
    const threes = [...h.hurts, ...h.works].some(x => x.k === "three");
    const f = ps => ps.map(p => `${who(p)} (${p.pf}, ${mmss(p.sec)} min)`).join(", ");
    const fl = [h.protect.length ? `<b>Protect: ${f(h.protect)}.</b>` : "Nobody of ours has 3 fouls.",
      h.watch.length ? `On 2: ${h.watch.map(who).join(", ")}.` : "", h.attack.length ? `<b>Attack: ${f(h.attack)}.</b>` : ""].filter(Boolean).join(" ");
    return `<section class="card half"><h2>First half · ${h.score[1]}–${h.score[2]}</h2>
      ${row("bad", "Hurts us", h.hurts)}
      ${row("ok", "Works", h.works)}
      <div class="hs ${h.protect.length ? "warn" : ""}"><div class="hl">Fouls</div><div>${fl}</div></div>
      ${threes ? `<p class="note"><b>Threes in one half do not tell the next one:</b> ask if the shots were open, not if they went in.</p>` : ""}
      <p class="note">Points = for ${esc(A.teamName[u])}, against a league-average half on the same number of shots, possessions and rebounds. Paler = small, under 3 points. Play-by-play count, our calculation.</p></section>`;
  }

  // ---------- end of the game
  function endCard() {
    if (!window.endgameActive(A)) return "";
    const u = usNo(), o = 3 - u, codes = {}; codes[teamNo(cfg.h)] = cfg.h; codes[teamNo(cfg.a)] = cfg.a;
    const g = window.endgame(A, feed, cfg, u, codes), us = esc(A.teamName[u]), them = esc(A.teamName[o]);
    const nm = p => `#${esc(p.num)} ${esc(p.name)}`;
    const ftx = p => (p.a ? `${p.m}/${p.a}${p.fta ? ` (today ${p.ftm}/${p.fta})` : ""}` : "no free throws yet");
    const li = ps => ps.map(p => `<b>${nm(p)}</b> ${ftx(p)}`).join(" · ");
    const give = (n, a, b) => (g.toGive(n) ? `${a} ${g.toGive(n)} foul${g.toGive(n) > 1 ? "s" : ""} to give before free throws.` : `${b}`);
    const row = (cls, lab, t) => `<div class="hs ${cls}"><div class="hl">${lab}</div><div>${t}</div></div>`;
    const sh = g.shooters.map(p => `<b>${nm(p)}</b>${p.onCourt ? "" : " (bench)"} ${[p.clutch[1] ? `${p.clutch[0]}/${p.clutch[1]} in close games` : "", p.late[1] ? `${p.late[0]}/${p.late[1]} today since Q4` : ""].filter(Boolean).join(", ")}`).join(" · ");
    const worst = g.theirs.slice(0, 2), best = g.theirs.slice(2).slice(-2).reverse();
    return `<section class="card end"><h2>End of the game · ${g.margin ? `${us} ${g.margin > 0 ? "+" : "−"}${Math.abs(g.margin)}` : "level"} · timeouts left: ${us} ${timeoutsLeft(u)}, ${them} ${timeoutsLeft(o)}</h2>
      ${row(g.toGive(u) ? "" : "warn", "Bonus", `${give(u, "We have", "<b>Every foul of ours is 2 free throws.</b>")} ${give(o, "They have", "<b>Every foul of theirs: we shoot 2.</b>")}`)}
      ${worst.length ? row("ok", "Foul", li(worst)) : ""}${best.length ? row("bad", "Don't foul", li(best)) : ""}
      ${sh ? row("bad", "They go to", sh) : ""}
      ${g.ours.length ? row("ok", "Our ball", `${li(g.ours.slice(0, 3))}${g.bench.length ? `<div class="note">Bench: ${li(g.bench)}</div>` : ""}`) : ""}
      <p class="note">Free throws made/attempts, ${cfg.ft ? "season with today" : "only today (no season numbers in this link)"}; the players on the floor, weakest shooter first under Foul, best first under Our ball. ${g.games ? `Close games = last 5 min within 5 points, ${g.games} game${g.games > 1 ? "s" : ""} of ${them}: a small sample.` : ""}</p></section>`;
  }

  // ---------- scoring: where the points come from with these players on the floor
  let scSide = "def", scScope = "five";
  function scoring() {
    const L = window.LiveSources, u = usNo(), o = 3 - u, def = scSide === "def", scorer = def ? o : u;
    const five = list(u).filter(p => p.onCourt).map(p => String(p.sid)).sort().join();
    const lastPer = A.stints.length ? A.stints[A.stints.length - 1].per : A.period, per = A.sec === 0 && A.period > 1 ? lastPer : A.period;
    const inPer = x => x.per === per;
    const keep = scScope === "five" ? x => x.on[u] === five : scScope === "per" ? inPer : () => true;
    const d = L.sources(A, scorer, keep), nm = p => `#${esc(p.num)} ${esc(p.name)}`;
    const btn = (g, v, t, on) => `<button data-sc="${g}:${v}" aria-pressed="${on}">${t}</button>`;
    const bar = `<div class="seg">${btn("side", "def", "Our defence", def)}${btn("side", "att", "Our attack", !def)}</div>
      <div class="seg">${btn("scope", "five", "This five", scScope === "five")}${btn("scope", "per", perName(per), scScope === "per")}${btn("scope", "all", "Game", scScope === "all")}</div>`;
    const phrase = (x, w) => `<b>${w}: ${x.label.toLowerCase()}</b>, ${x.pts} of ${d.pts} points (usual ${x.usual.toFixed(0)})${x.top && x.diff > 0 ? `. Most: ${nm(x.top.p)} ${x.top.pts}` : ""}.${x.k === "three" ? " Ask if the shots were open, not if they went in." : ""}`;
    const say = [];
    if (d.early) say.push(`<div class="hs"><div class="hl">Too early</div><div>${d.poss} possession${d.poss === 1 ? "" : "s"}: read the shots below, not the points.</div></div>`);
    else {
      if (d.over) say.push(`<div class="hs ${def ? "bad" : "ok"}"><div class="hl">${def ? "Problem" : "Works"}</div><div>${phrase(d.over, def ? "They score" : "We score")}</div></div>`);
      if (d.under) say.push(`<div class="hs ${def ? "ok" : "bad"}"><div class="hl">${def ? "We stop" : "Missing"}</div><div>${phrase(d.under, "Little from")}</div></div>`);
      if (!say.length) say.push(`<div class="hs"><div class="hl">Nothing</div><div>No source is 3 points away from usual.</div></div>`);
    }
    const r = L.runNow(A, u), miss = r && [["tov", "turnover"], ["rim", "miss at the rim", "misses at the rim"], ["two", "missed two outside the rim", "missed twos outside the rim"], ["three", "missed three"], ["ft", "missed free throw"]]
      .filter(([k]) => r.ours[k]).map(([k, a, b]) => `${r.ours[k]} ${r.ours[k] > 1 ? b || a + "s" : a}`).join(", ");
    const run = r && !A.final ? `<div class="hs bad"><div class="hl">Run ${r.pts}–0</div><div><b>They score:</b> ${r.src.map(([l, p]) => `${l.toLowerCase()} ${p}`).join(", ")}.${miss ? ` <b>We:</b> ${miss}.` : ""}</div></div>` : "";
    const max = Math.max(1, ...d.rows.map(x => Math.max(x.pts, x.usual)));
    const rows = d.rows.map(x => `<tr><td>${x.label}</td><td class="r hi ${!d.early && Math.abs(x.diff) >= 3 ? ((x.diff > 0) === def ? "neg" : "pos") : ""}">${x.pts}</td><td class="r mut">${x.usual.toFixed(0)}</td>
      <td class="barc"><span class="barx" style="width:${(100 * x.pts) / max}%"></span><i style="left:${(100 * x.usual) / max}%"></i></td><td>${x.top ? `${nm(x.top.p)} ${x.top.pts}` : ""}</td></tr>`).join("");
    const z = k => `${d.zone[k][0]}/${d.zone[k][1]}`;
    const centreOf = ids => ids.map(i => A.players[i]).filter(Boolean).sort((a, b) => posOf(b) - posOf(a) || b.h - a.h)[0];
    const cs = L.byCentre(A, u, scorer, scScope === "per" ? inPer : () => true, centreOf);
    const crow = c => `<tr><td>${nm(c.p)}${c.p.onCourt ? " · on" : ""}</td><td class="r">${mmss(c.sec)}</td><td class="r">${c.poss}</td><td class="r hi">${c.pts}</td><td class="r hi">${c.sec >= 180 ? ((600 * c.pts) / c.sec).toFixed(1) : "–"}</td>
      ${c.rows.map(x => `<td class="r">${x.pts}</td>`).join("")}<td class="r">${c.zone.rim[0]}/${c.zone.rim[1]}</td></tr>`;
    const names = list(u).filter(p => p.onCourt).sort((a, b) => posOf(a) - posOf(b)).map(nm).join(", ");
    const what = scScope === "five" ? `This five: ${names}` : scScope === "per" ? perName(per) : "Whole game";
    return `<section class="card"><div class="segs">${bar}</div>
      <p class="top5"><b>${what}</b><br>${mmss(d.sec)}${scScope === "five" ? " together today" : ""} · ${d.pts} point${d.pts === 1 ? "" : "s"} ${def ? "allowed" : "scored"} in ${d.poss} possession${d.poss === 1 ? "" : "s"}</p>${run}${say.join("")}</section>
    <section class="card"><h2>${def ? "Points allowed" : "Points scored"} by source</h2><div class="scroll"><table class="srcs"><tr><th>Source</th><th class="r">Points</th><th class="r">Usual</th><th></th><th>Most</th></tr>${rows}</table></div>
      <p class="shots"><b>${def ? "Shots we allow" : "Our shots"}:</b> at the rim ${z("rim")} · other twos ${z("two")} · threes ${z("three")} · free throws ${z("ft")} · <b>${def ? "turnovers we force" : "our turnovers"}</b> ${d.tov}</p>
      <p class="note">Every point has one source, so they add up to the score. Order: second chance, after ${def ? "our" : "their"} turnover (breaks after steals are here), free throws, fast break (shot within 8 s of a defensive rebound), then the rim, other twos and threes. "Shots" counts all of them, whatever the source. Usual (the thin line) = league average on the same number of possessions.</p></section>
    <section class="card"><h2>With each centre of ours, ${scScope === "per" ? perName(per) : "whole game"} · ${def ? "points allowed" : "points scored"}</h2><div class="scroll"><table class="bring"><tr><th>Centre</th><th class="r">Min</th><th class="r">Poss</th><th class="r">Pts</th><th class="r">Per 10 min</th>
      ${["Rim", "2s", "3s", "FT", "Break", "TO", "2nd ch."].map(t => `<th class="r">${t}</th>`).join("")}<th class="r">Rim shots</th></tr>${cs.map(crow).join("")}</table></div>
      <p class="note">The other four and the opponent's five change too: this shows where to look, not who is to blame. Centre = the biggest position on the floor.</p></section>`;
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
    return `${halfCard()}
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
    $("view").innerHTML = replay + (view === "match" ? match() : view === "scoring" ? scoring() : view === "board" ? board() : breaks());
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

  for (const v of ["match", "scoring", "breaks", "board"]) $("tab-" + v).onclick = () => {
    view = v;
    for (const w of ["match", "scoring", "breaks", "board"]) $("tab-" + w).setAttribute("aria-pressed", String(w === v));
    render();
  };
  $("view").addEventListener("click", e => {
    const c = e.target.closest("button[data-sc]");
    if (c && A) { const [g, v] = c.dataset.sc.split(":"); if (g === "side") scSide = v; else scScope = v; return render(); }
    const b = e.target.closest("button[data-pick],button[data-pin]"); if (!b || !A) return;
    if (b.dataset.pick) picker = picker === b.dataset.pick ? null : b.dataset.pick;
    else {
      const [n, s, sid] = b.dataset.pin.split(":"), key = `${n}:${s}`;
      if (sid === "auto") delete pins[key];
      else {
        for (const [o] of SLOTS) if (pins[`${n}:${o}`] && pins[`${n}:${o}`].sid === +sid) delete pins[`${n}:${o}`];
        pins[key] = { sid: +sid, inAt: A.players[sid].inAt };
      }
      savePins(); picker = null;
    }
    render();
  });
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
