// Billit's own sales forecast. It learns each shop from that shop's daily sales and nothing else:
//
//   sales on a day = normal level × how that weekday usually goes × the way sales are moving
//
// Medians are used throughout, so one party order can't pull the numbers. This file is only the maths: it never touches
// the database, so it can be tested on made-up shops and another model can take its place. Days are whole numbers
// (days since 1 January 1970, India time) and money is paise.
export const NEED_DAYS = 28;         // days with sales before an owner sees a forecast
export const AHEAD = 7;
export const WINDOW = 84;            // days it learns from. Older sales say little about next week.
const PRACTICE_FROM = 14, PRACTICE_DAYS = 28;
const MAX_WEEK_ERROR = 0.25;         // further off than this in practice, and the forecast stays hidden
const FADE = 0.85;                   // a rise or fall counts for less the further ahead it is carried

export const weekday = day => (day + 4) % 7;      // 0 is Sunday
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const sum = l => l.reduce((a, b) => a + b, 0);
const fades = age => 0.5 ** (age / 21);           // a sale three weeks old counts half as much as one today

// The middle value, where each value counts by its weight. pairs: [value, weight]
function middle(pairs, at = 0.5) {
  const l = [...pairs].sort((a, b) => a[0] - b[0]), half = sum(l.map(x => x[1])) * at;
  let seen = 0;
  for (let i = 0; i < l.length; i++) {
    seen += l[i][1];
    if (seen > half) return l[i][0];
    if (seen === half) return i + 1 < l.length ? (l[i][0] + l[i + 1][0]) / 2 : l[i][0];
  }
  return l.at(-1)?.[0] ?? 0;
}

// Learns a shop from its days with sales: [{ day, revenue, orders }], oldest first. asOf is the last day it may know about.
// Worked in logarithms, so a weekday is "1.4 times normal" and not "₹2,000 more".
// open: every day with sales, also the unusual ones that aren't learned from, to see which weekdays the shop is shut.
export function train(sales, asOf, open = sales) {
  const days = sales.filter(d => d.day <= asOf && d.day > asOf - WINDOW && d.revenue > 0);
  if (!days.length) return null;
  const y = days.map(d => Math.log(d.revenue)), ago = days.map(d => d.day - asOf), w = ago.map(a => fades(-a));
  const usual = Array(7).fill(0);
  let level = 0, slope = 0;
  for (let round = 0; round < 4; round++) {
    const flat = y.map((v, i) => v - usual[weekday(days[i].day)]);
    // How sales are moving: the middle of the slopes between days at least a week apart. Believed only as far as the days agree.
    const slopes = [];
    for (let i = 0; i < flat.length; i++) for (let j = i + 1; j < flat.length; j++)
      if (ago[j] - ago[i] >= 7) slopes.push([(flat[j] - flat[i]) / (ago[j] - ago[i]), w[i] * w[j] * (ago[j] - ago[i])]);
    if (slopes.length >= 20) {
      const mid = middle(slopes), sure = Math.abs(sum(slopes.map(([s, k]) => Math.sign(s) * k)) / sum(slopes.map(s => s[1])));
      slope = clamp(mid * clamp((sure - 0.15) / 0.35, 0, 1), -0.015, 0.015);
    }
    level = middle(flat.map((v, i) => [v - slope * ago[i], w[i]]));
    for (let d = 0; d < 7; d++) {
      const mine = days.flatMap((x, i) => (weekday(x.day) === d ? [[y[i] - level - slope * ago[i], w[i]]] : []));
      const n = sum(mine.map(m => m[1]));
      usual[d] = mine.length ? middle(mine) * n / (n + 0.6) : 0;      // few examples of a weekday: stay near normal
    }
  }
  // The middle of a day's sales is a little below its average, because good days are further from normal than bad ones.
  const lift = clamp(sum(y.map((v, i) => w[i] * Math.exp(clamp(v - level - slope * ago[i] - usual[weekday(days[i].day)], -0.7, 0.7)))) / sum(w), 0.95, 1.15);
  // A weekday the shop is usually shut: no sales on most of the last ones, counted from the shop's first sale.
  const sold = new Set(open.map(d => d.day)), first = Math.max(asOf - WINDOW, Math.min(...sold)), shut = Array(7).fill(false);
  for (let d = 0; d < 7; d++) {
    const last = [];
    for (let k = asOf; k >= first && last.length < 6; k--) if (weekday(k) === d) last.push(sold.has(k));
    shut[d] = last.length >= 3 && last.filter(Boolean).length / last.length < 0.35;
  }
  const bill = middle(days.filter(d => d.orders > 0).map(d => [d.revenue / d.orders, fades(asOf - d.day)])) || 1;
  return { asOf, level, slope, usual, lift, shut, bill };
}

export function predict(m, day) {
  let moved = 0;
  for (let h = 1; h <= day - m.asOf; h++) moved += m.slope * FADE ** h;
  return Math.exp(m.level + moved + m.usual[weekday(day)]) * m.lift;
}

// The simplest guess anyone would make: the same as the last time this weekday had sales.
function sameAsLast(sales, asOf, day) {
  let last = null, any = null;
  for (const d of sales) { if (d.day > asOf) break; any = d; if (weekday(d.day) === weekday(day)) last = d; }
  return (last || any)?.revenue ?? 0;
}

// Practice: go back to each recent day, learn only from what was known then, and compare the next 7 days with what happened.
function practise(sales, asOf) {
  const real = new Map(sales.map(d => [d.day, d.revenue])), days = [], weeks = [];
  for (let from = Math.max(asOf - PRACTICE_DAYS, sales[0].day + PRACTICE_FROM - 1); from < asOf; from++) {
    const known = sales.filter(d => d.day <= from);
    if (known.length < PRACTICE_FROM * 0.7) continue;
    const m = train(known, from);
    if (!m) continue;
    let guess = 0, happened = 0, n = 0;
    for (let day = from + 1; day <= from + AHEAD && day <= asOf; day++) {
      if (!real.has(day)) continue;
      const g = predict(m, day), r = real.get(day);
      days.push({ g, r, simple: sameAsLast(known, from, day), w: fades(asOf - day) });
      guess += g; happened += r; n++;
    }
    if (from + AHEAD <= asOf && n >= 3) weeks.push({ g: guess, r: happened });
  }
  const off = (l, key) => sum(l.map(x => Math.abs(x[key] - x.r))) / (sum(l.map(x => x.r)) || 1);
  // A typical week, so that one party order doesn't hide a forecast that is right in every other week.
  const weekError = middle(weeks.map(x => [Math.abs(x.g - x.r) / x.r, 1]));
  return { days, weeks, dayError: off(days, 'g'), simpleError: off(days, 'simple'), weekError };
}

// Everything the owner's screen needs. all: days with sales up to yesterday, oldest first. A day marked skip (paused for
// hours) is not learned from.
export function forecast(all, today) {
  const asOf = today - 1, open = all.filter(d => d.day <= asOf && d.day > asOf - WINDOW && d.revenue > 0), sales = open.filter(d => !d.skip), have = sales.length;
  if (have < NEED_DAYS) return { state: 'collecting', have, need: NEED_DAYS };
  if (asOf - open.at(-1).day > 10) return { state: 'quiet', have, need: NEED_DAYS };      // not used lately, so next week can't be known
  const past = practise(sales, asOf), m = train(sales, asOf, open);
  const good = past.weeks.length >= 5 && past.weekError <= MAX_WEEK_ERROR && (past.dayError <= past.simpleError * 1.05 || past.dayError < 0.1);
  if (!good) return { state: 'learning', have, need: NEED_DAYS };
  // The range is how far off practice was: about 8 of 10 real days should fall inside it.
  const ratios = past.days.map(x => [x.r / x.g, x.w]);
  const lo = clamp(middle(ratios, 0.06), 0.3, 0.92), hi = clamp(middle(ratios, 0.94), 1.08, 2.5);
  const weekOff = past.weeks.map(x => [Math.abs(x.r / x.g - 1), 1]), spread = clamp(Math.max(middle(weekOff, 0.85) * 1.15, (hi - lo) / 2 / Math.sqrt(AHEAD)), 0.05, 0.4);
  const days = Array.from({ length: AHEAD }, (_, i) => {
    const day = today + i, shut = m.shut[weekday(day)], mid = shut ? 0 : predict(m, day);
    return { day, shut, mid: Math.round(mid), low: Math.round(mid * lo), high: Math.round(mid * hi), orders: shut ? 0 : Math.max(1, Math.round(mid / m.bill)) };
  });
  const week = sum(days.map(d => d.mid));
  return { state: 'ready', have, need: NEED_DAYS, days, week: { mid: week, low: Math.round(week * (1 - spread)), high: Math.round(week * (1 + spread)) }, dayError: past.dayError, weekError: past.weekError, simpleError: past.simpleError, model: m };
}
