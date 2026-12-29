// TenkaPlanner: Upgrade planner: the upgrade path from the best teams of the target set to the best set of the ranking.
// Plain script, loaded in order by index.html; all files share one global scope.

// Only the characters the best set still needs are upgraded, so the path costs nothing extra. After each step the best
// registered team (or set of up to k teams with no shared character) that can be built is looked up again. A step is
// one character whenever that alone gives more damage, or the fewest characters that do together.
const PATH_EXACT = 8;          // up to this many characters every order is compared; above it, the best next step is taken
const PATH_LOOKS = 40;         // next steps compared at each size in that case
const PATH_NODES = 100000;    // limit for one search of the best set
let upPathOn = false, upPathLazy = false, upPathMemo = null;
const bits = m => { let n = 0; for (; m; m &= m - 1) n++; return n; };

const maskClash = (a, b) => { for (let w = 0; w < a.length; w++) if (a[w] & b[w]) return true; return false; };

// the best set of up to k teams with no shared character; teams: strongest first, each with its character mask
// known: a set found before; it is returned unless there is a better one
function bestSetOf(teams, k, known = { teams: [], sum: 0 }) {
  let best = known.sum, out = known.teams, nodes = 0;
  const sel = [], clash = maskClash;
  // from: where to go on in the list, whose teams share no character with the ones picked, except (not) the last one
  (function go(list, from, not, sum) {
    if (sum > best) { best = sum; out = sel.slice(); }
    const left = k - sel.length;
    if (!left) return;
    if (left === 1) {   // the strongest one that fits is all there is to find
      for (let i = from; i < list.length && sum + list[i].t.dmg > best; i++) if (!not || !clash(list[i].mask, not)) {
        best = sum + list[i].t.dmg; out = [...sel, list[i].t];
        return;
      }
      return;
    }
    const fits = [];
    for (let i = from; i < list.length; i++) if (!not || !clash(list[i].mask, not)) fits.push(list[i]);
    for (let i = 0; i < fits.length; i++) {
      let top = sum;   // the most the rest of the list could add
      for (let j = i; j < i + left && j < fits.length; j++) top += fits[j].t.dmg;
      if (top <= best || ++nodes > PATH_NODES) return;
      sel.push(fits[i].t);
      go(fits, i + 1, fits[i].mask, sum + fits[i].t.dmg);
      sel.pop();
    }
  })(teams, 0, null, 0);
  return { teams: out, sum: best };
}

// { start: {teams, sum}, steps: [{ids, teams, sum}] }: ids are the characters upgraded in that step
function upgradePath(best, teams, target, k) {
  const need = [...new Set(best.teams.flatMap(t => t.ids))].filter(id => !target.has(id));
  const bit = new Map(need.map((id, i) => [id, 1 << i]));
  const seen = new Set(), list = [];
  for (const t of teams) {   // already strongest first
    if (!t.ids.every(id => target.has(id) || bit.has(id))) continue;
    const who = sortedIds(t.ids).join();
    if (seen.has(who) || !(t.dmg > 0)) continue;   // same characters in another order: the stronger one is enough
    seen.add(who); list.push(t);
  }
  const { masks } = teamMasks(list);
  const all = list.map((t, i) => ({ t, mask: masks[i], need: t.ids.reduce((m, id) => m | (bit.get(id) || 0), 0) }));
  const memo = new Map();
  const full = 2 ** need.length - 1, chain = [];
  const at = S => {
    if (!memo.has(S)) {
      // what one character less could already build is a good start (for all of them: the best set itself)
      let known = S === full ? best : undefined;
      for (let m = S; m; m &= m - 1) { const x = memo.get(S & ~(m & -m)); if (x && !(x.sum <= known?.sum)) known = x; }
      memo.set(S, bestSetOf(all.filter(x => !(x.need & ~S)), k, known));
    }
    return memo.get(S);
  };
  const goal = at(full).sum;

  if (need.length <= PATH_EXACT) {
    // the order with the most steps; among those, the one that has the damage earliest
    const done = new Map();
    const from = S => {
      if (done.has(S)) return done.get(S);
      const now = at(S).sum;
      let r = null;
      if (now >= goal) r = { n: 0, loss: 0, next: 0 };
      else for (let add = full & ~S, a = add; a; a = (a - 1) & add) {
        if (at(S | a).sum <= now) continue;
        const f = from(S | a), n = f.n + 1, loss = f.loss + bits(a) * (goal - now);
        if (!r || n > r.n || (n === r.n && loss < r.loss)) r = { n, loss, next: S | a };
      }
      done.set(S, r);
      return r;
    };
    for (let S = 0, f; (f = from(S)).next; S = f.next) chain.push(f.next);
  } else {
    for (let S = 0; at(S).sum < goal;) {
      const adds = [...new Set(all.map(x => x.need & ~S))].filter(Boolean).sort((a, b) => bits(a) - bits(b));
      const now = at(S);
      let next = 0, size = 0, looks = 0, got = now;
      for (const a of adds) {
        if (bits(a) !== size) { if (next) break; size = bits(a); looks = 0; }
        if (looks++ >= PATH_LOOKS) continue;
        // only a better set than the best one so far matters, which ends most searches early
        const g = bestSetOf(all.filter(x => !(x.need & ~(S | a))), k, got);
        if (g.sum > got.sum) { next = S | a; got = g; }
      }
      if (next) memo.set(next, got);
      chain.push(S = next || full);
    }
  }
  let before = 0;
  return { start: at(0), steps: chain.map(S => {
    const ids = need.filter(id => bit.get(id) & S & ~before);
    before = S;
    return { ids, ...at(S) };
  }) };
}

// The lazy path: where the direct one needs several characters at once, characters outside the best set are upgraded
// one by one instead for as long as that gives more damage, the biggest gain first. It costs extra upgrades, and still
// ends in the best set. Those characters are listed in the step's extra.
function lazyPath(direct, best, teams, target, k) {
  const cut = direct.steps.findIndex(s => s.ids.length > 1);
  if (cut < 0) return direct;
  const steps = direct.steps.slice(0, cut), goal = direct.steps.at(-1);
  const final = new Set([...direct.steps.flatMap(s => s.ids), ...target]);
  const have = new Set([...target, ...steps.flatMap(s => s.ids)]);
  const seen = new Set(), list = [];
  for (const t of teams) {   // strongest first
    const who = t.ids.slice().sort().join();
    if (seen.has(who) || !(t.dmg > 0)) continue;
    seen.add(who); list.push(t);
  }
  const { masks } = teamMasks(list);
  let cur = steps.at(-1) || direct.start, left = list.map((t, i) => ({ t, mask: masks[i] }));
  const can = [];   // the teams that can be built
  while (cur.sum < goal.sum) {
    left = left.filter(x => {
      x.miss = x.t.ids.filter(id => !have.has(id));
      if (x.miss.length) return true;
      can.push(x);
    });
    can.sort((a, b) => b.t.dmg - a.t.dmg);
    let rest = 0;   // the most the other teams of a set could add
    for (const x of can.slice(0, k - 1)) rest += x.t.dmg;
    // the best set with one of these teams in it, if it beats the current one
    const find = ok => {
      let got = null, sum = cur.sum;
      for (const x of left) {
        if (x.t.dmg + rest <= sum) break;
        if (!ok(x)) continue;
        const r = k > 1 ? bestSetOf(can.filter(y => !maskClash(x.mask, y.mask)), k - 1, { teams: [], sum: Math.max(0, sum - x.t.dmg) }) : { teams: [], sum: 0 };
        const total = [x.t, ...r.teams].reduce((n, t) => n + t.dmg, 0);
        if (total > sum) { sum = total; got = { ids: x.miss, teams: [x.t, ...r.teams], sum }; }
      }
      return got;
    };
    const own = x => x.miss.every(id => final.has(id));
    let next = find(x => x.miss.length === 1 && own(x)) || find(x => x.miss.length === 1);
    for (let n = 2; n <= 5 && !next; n++) next = find(x => x.miss.length === n && own(x));
    if (!next || next.sum >= goal.sum) {   // the end: the best set itself
      const ids = [...new Set(goal.teams.flatMap(t => t.ids))].filter(id => !have.has(id));
      if (!next || ids.length <= next.ids.length) next = { ids, teams: goal.teams, sum: goal.sum };
    }
    next.extra = next.ids.filter(id => !final.has(id));
    next.ids.forEach(id => have.add(id));
    steps.push(cur = next);
  }
  return { start: direct.start, steps };
}

function upPathHtml(best, teams, target, k, targetL, groupHtml) {
  const key = [rankedKey, k, state.planner.hp, sortedIds([...target]).join(), best.teams.map(t => t.d.id).join()].join("|");
  if (upPathMemo?.key !== key) upPathMemo = { key, path: upgradePath(best, teams, target, k) };
  const direct = upPathMemo.path, lazy = direct.steps.some(s => s.ids.length > 1);   // otherwise both are the same
  if (lazy && upPathLazy && !upPathMemo.lazy) upPathMemo.lazy = lazyPath(direct, best, teams, target, k);
  const { start, steps } = lazy && upPathLazy ? upPathMemo.lazy : direct;
  let prev = start.sum;
  const row = (n, who, html) => `<div class="plrow"><span class="n">${n}</span><span class="who">${who}</span>${html}<span></span></div>`;
  return `<div class="uppath">
    <p class="muted">${tx(k > 1 ? "up.path.infoK" : "up.path.info1", { target: targetL })}</p>
    ${lazy ? `<label class="uplazy"><input type="checkbox" id="plLazy" ${upPathLazy ? "checked" : ""}> ${tx("up.path.lazy")}</label>` : ""}
    ${row("", `<b>${tx("up.path.now")}</b>`, start.teams.length ? groupHtml(start, () => false) : `<span class="muted">${tx("up.path.none", { target: targetL })}</span>`)}
    ${steps.map((s, i) => {
      const gain = s.sum - prev, pct = prev ? gain / prev * 100 : 0;
      prev = s.sum;
      return row(i + 1 + ".", `<span class="upadd">${s.ids.map(id => `<span class="who">${plMini(id, { big: true })}<span><b>${esc(nameOf(byId.get(id)))}</b><br>${s.extra?.includes(id) ? `<span class="meta">${tx("up.path.extra")}</span><br>` : ""}
        <button data-pldone="${id}" style="font-size:11px;padding:1px 6px;margin-top:2px">+ ${targetL}</button></span></span>`).join("")}
        <span class="upgain">+${fmtDmg(gain)}${pct ? ` (+${pct < 10 ? pct.toFixed(1) : Math.round(pct)}%)` : ""}</span></span>`, groupHtml(s, id => s.ids.includes(id)));
    }).join("")}
  </div>`;
}
