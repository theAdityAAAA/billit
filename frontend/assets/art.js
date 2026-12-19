// Draws a picture for a menu item from its name, for items that have no photo yet.
// draw(name, category) gives SVG text, or '' when we have no fitting drawing.

const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => { const x = rgb(a), y = rgb(b); return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join(''); };
const dark = (c, t = 0.2) => mix(c, '#3d0f22', t), light = (c, t = 0.4) => mix(c, '#ffffff', t);
const n1 = v => Math.round(v * 10) / 10;

const CREAM = '#fff6e6', CHOC = '#5a2d1c', DEEP = '#37190f', MILK = '#9a5b35', CARAMEL = '#d98a2b', VANILLA = '#f3d08c', PINK = '#f48fa8';

// c: outside, s: sponge, f: filling, d: drip, t: toppings. The first match sets the colours; toppings come from up to two matches.
const FLAVOURS = [
  [/oreo|cookies/i, { c: '#f4efe9', s: DEEP, f: '#ffffff', t: 'oreo' }],
  [/kit ?kat/i, { c: MILK, s: CHOC, f: CREAM, d: CHOC, t: 'kitkat' }],
  [/gems/i, { c: MILK, s: CHOC, f: CREAM, t: 'gems' }],
  [/snickers/i, { c: MILK, s: CHOC, f: CARAMEL, d: CARAMEL, t: 'nut' }],
  [/nutella|rocher/i, { c: '#7b4326', s: CHOC, f: '#8a4d2b', d: DEEP, t: 'ball' }],
  [/biscoff|lotus/i, { c: '#e0a565', s: '#c67f3d', f: CREAM, d: '#b8692b', t: 'biscuit' }],
  [/tiramisu|caf[eé]|coffee|mocha|opera/i, { c: '#d9b48c', s: '#8a5a3a', f: CREAM, d: '#5a3421', t: 'bean' }],
  [/red velvet|r\. ?v\./i, { c: CREAM, s: '#b3172f', f: CREAM, t: 'crumb' }],
  [/rose|gulkand/i, { c: '#f7b3c2', s: '#f3c9a6', f: '#d94d74', t: 'rose' }],
  [/flower/i, { c: '#fbd3dc', s: VANILLA, f: CREAM, t: 'rose' }],
  [/rasmalai/i, { c: '#ffe27a', s: '#f6cf6b', f: CREAM, t: 'pista' }],
  [/gulab ?jamun/i, { c: CREAM, s: '#d9974f', f: '#fff2d6', t: 'jamun' }],
  [/motichoor|boondi|lad(d)?oo?u?/i, { c: '#ffb13d', s: '#f08a1d', f: CREAM, t: 'ladoo' }],
  [/kaju|katli/i, { c: '#f2e6cf', s: '#ead2a4', f: CREAM, t: 'katli' }],
  [/rainbow/i, { c: CREAM, s: '#ff6b6b', f: CREAM, rainbow: 1, t: 'gems' }],
  [/cupid|heart/i, { c: '#ef5d7c', s: '#b3172f', f: CREAM, t: 'heart' }],
  [/black forest/i, { c: CREAM, s: CHOC, f: '#fffaf2', t: 'cherry', u: 'curl' }],
  [/white forest/i, { c: '#fffaf0', s: VANILLA, f: '#ffffff', t: 'cherry', u: 'coco' }],
  [/cherry/i, { c: '#f7a3b3', s: CHOC, f: '#c2183c', t: 'cherry' }],
  [/raspberry/i, { c: '#f06a8d', s: '#b3172f', f: CREAM, d: '#c2183c', t: 'raspberry' }],
  [/strawberry/i, { c: '#fbb4c1', s: VANILLA, f: '#e8476a', d: '#e8476a', t: 'strawberry' }],
  [/blueberry/i, { c: '#b9b3e6', s: VANILLA, f: '#5b55a8', d: '#5b55a8', t: 'blueberry' }],
  [/berr/i, { c: '#f8c9d4', s: VANILLA, f: '#a8325e', t: 'raspberry', u: 'blueberry' }],
  [/pi[nñ]a|pineapple/i, { c: '#fff3c4', s: '#f6d26b', f: CREAM, t: 'pineapple', u: 'cherry' }],
  [/mango/i, { c: '#ffd257', s: '#f7c54a', f: CREAM, d: '#f59a12', t: 'mango' }],
  [/banoffee|banana/i, { c: '#f7dfa0', s: '#d9a05a', f: CREAM, d: CARAMEL, t: 'banana' }],
  [/fruit/i, { c: CREAM, s: VANILLA, f: '#ffd257', t: 'strawberry', u: 'kiwi' }],
  [/coconut/i, { c: '#ffffff', s: VANILLA, f: '#fff6e6', t: 'coco' }],
  [/pista/i, { c: '#c9dc8e', s: '#a9c368', f: CREAM, t: 'pista' }],
  [/walnut|almond|hazelnut|nuts/i, { c: '#c98f56', s: CHOC, f: CREAM, d: CHOC, t: 'nut' }],
  [/butterscotch/i, { c: '#f2bd5e', s: VANILLA, f: CREAM, d: CARAMEL, t: 'praline' }],
  [/caramel|golden/i, { c: '#eebf7c', s: CHOC, f: CARAMEL, d: CARAMEL, t: 'gold' }],
  [/triple choc/i, { c: CHOC, s: DEEP, f: CREAM, d: CREAM, t: 'curl' }],
  [/chips/i, { c: '#f0dcc0', s: CHOC, f: CREAM, t: 'chip' }],
  [/bomb|globe/i, { c: CHOC, s: DEEP, f: MILK, d: DEEP, t: 'ball' }],
  [/milk choc/i, { c: '#a9683f', s: MILK, f: CREAM, t: 'curl' }],
  [/cream cheese|new york|original/i, { c: '#fff3d2', s: '#f5dfa8', f: '#fff8e6', t: 'crumb' }],
  [/knight/i, { c: '#3a1a10', s: DEEP, f: CARAMEL, t: 'kitkat', pipe: MILK }],
  [/overload/i, { c: '#4a2215', s: DEEP, f: '#7b4326', d: '#2a110a', t: 'ball', u: 'oreo' }],
  [/fudg/i, { c: '#6b3520', s: DEEP, f: CHOC, d: '#3a1a10', t: 'chip', pipe: CREAM }],
  [/excess/i, { c: CHOC, s: DEEP, f: CREAM, d: '#2a110a', t: 'ball', u: 'chip', pipe: CREAM }],
  [/fantasy/i, { c: '#4a2215', s: '#7a1526', f: CREAM, d: '#2a110a', t: 'curl', pipe: PINK }],
  [/dark/i, { c: '#4a2215', s: DEEP, f: '#7b4326', d: '#2a110a', t: 'curl' }],
  [/choc|truffle|brownie/i, { c: CHOC, s: DEEP, f: '#8a4d2b', d: DEEP, t: 'curl' }],
  [/vanilla|white/i, { c: CREAM, s: VANILLA, f: '#ffffff', t: 'coco' }],
];
const PLAIN = { c: '#fbc6d0', s: VANILLA, f: CREAM, t: 'gems' };

const dot = (x, y, r, c) => `<circle cx="${n1(x)}" cy="${n1(y)}" r="${r}" fill="${c}"/>`;
const shine = (x, y, r) => `<ellipse cx="${n1(x)}" cy="${n1(y)}" rx="${r}" ry="${n1(r * 0.7)}" fill="#fff" opacity=".7"/>`;
const at = (x, y, body, turn = 0) => `<g transform="translate(${n1(x)} ${n1(y)})${turn ? ` rotate(${n1(turn)})` : ''}">${body}</g>`;

// Each topping stands on the point 0,0 and is about 20 wide.
const berry = (c, p) => p.map(([x, y]) => dot(x, y, 3.4, c) + dot(x - 1, y - 1.1, 1, light(c, 0.5))).join('');
const TOPS = {
  cherry: () => `<path d="M1-14C2-24 8-29 13-31" fill="none" stroke="#4f7d2c" stroke-width="2" stroke-linecap="round"/>${dot(0, -8, 8.5, '#c3112f')}<path d="M5-15A8.500 8.500 0 0 1-3 0 8.500 8.500 0 0 0 5-15z" fill="#8c0a22"/>${shine(-3, -11.5, 2.3)}`,
  strawberry: () => `<path d="M-9-13C-9-19 9-19 9-13 9-6 3 1 0 2-3 1-9-6-9-13z" fill="#e0203d"/><path d="M9-13C9-6 3 1 0 2 4-5 6-11 4-17 8-16 9-15 9-13z" fill="#b01230"/><path d="M-8-16-3-18-1-22 2-18 8-16 2-14-1-12-3-14z" fill="#4f8f2f"/><path d="M-5-9v1.500M-1-6v1.500M3-9v1.500M-2-11v1" stroke="#ffd98a" stroke-width="1.500" stroke-linecap="round"/>`,
  blueberry: () => [[-6, -4], [5, -4], [0, -11]].map(([x, y]) => dot(x, y, 5.6, '#474392') + dot(x + 1, y - 2.500, 1.800, '#2f2b6b') + shine(x - 2.400, y - 2.400, 1.300)).join(''),
  raspberry: () => berry('#d81f52', [[-5, -3], [0, -2], [5, -3], [-5, -8], [0, -7], [5, -8], [-3, -12], [3, -12]]),
  mango: () => [[-7, -3], [5, -4], [-1, -10]].map(([x, y]) => at(x, y, '<path d="M0-6 7-3 0 0-7-3z" fill="#ffc933"/><path d="M-7-3 0 0V6L-7 3z" fill="#f7a71b"/><path d="M7-3 0 0V6L7 3z" fill="#e98a0c"/>')).join(''),
  pineapple: () => '<ellipse cx="0" cy="-5" rx="12" ry="7" fill="#e8a413"/><ellipse cx="0" cy="-7" rx="12" ry="7" fill="#ffd545"/><ellipse cx="0" cy="-7" rx="4" ry="2.300" fill="#fff3c4"/><path d="M-8-9l4 1M8-9l-4 1M-7-4l4-1.500M7-4l-4-1.500" stroke="#e8a413" stroke-width="1.500" stroke-linecap="round"/>',
  banana: () => [[-5, -3], [5, -5]].map(([x, y]) => `<ellipse cx="${x}" cy="${y + 2}" rx="8" ry="4.600" fill="#dca93f"/><ellipse cx="${x}" cy="${y}" rx="8" ry="4.600" fill="#fff0b8"/><path d="M${x - 2} ${y}h4" stroke="#b98a3a" stroke-width="1.600" stroke-linecap="round"/>`).join(''),
  kiwi: () => '<ellipse cx="0" cy="-5" rx="9.500" ry="6" fill="#6d8f2b"/><ellipse cx="0" cy="-6.500" rx="9.500" ry="6" fill="#a9cf4b"/><ellipse cx="0" cy="-6.500" rx="3.400" ry="2" fill="#f0f7cf"/><path d="M-5-6.500h.1M5-6.500h.1M-3-9.500h.1M3-9.500h.1M-3-3.500h.1M3-3.500h.1" stroke="#33401a" stroke-width="1.700" stroke-linecap="round"/>',
  nut: () => [[-6, -3, -30], [5, -4, 25], [0, -9, 80]].map(([x, y, r]) => at(x, y, '<path d="M-7 0C-4-6 4-5 8 0 4 5-4 6-7 0z" fill="#c98544"/><path d="M-5 1C-1 3 3 3 7 0 4 5-4 6-5 1z" fill="#94572a"/>', r)).join(''),
  praline: () => [[-7, -2], [0, -4], [7, -2], [-3, -8], [4, -8]].map(([x, y], i) => at(x, y, `<path d="M-4 2-2-4 4-3 4 3z" fill="${i % 2 ? '#b9651a' : '#e39a34'}"/>`)).join(''),
  gold: () => [[-7, -2, 4], [1, -5, 5.500], [8, -2, 3.500]].map(([x, y, r]) => dot(x, y, r, '#e8a82c') + shine(x - r * 0.3, y - r * 0.35, r * 0.3)).join(''),
  chip: () => [[-7, -2], [1, -3], [8, -2], [-3, -8], [5, -8]].map(([x, y]) => at(x, y, `<path d="M-4 2C-4-2-1-2 0-6 1-2 4-2 4 2z" fill="${DEEP}"/>`)).join(''),
  curl: () => `<path d="M-10-3C-6-12-1-10 0-4M0-5C3-14 9-12 10-4M-5-9C-3-17 4-17 5-10" fill="none" stroke="#2a110a" stroke-width="4.500" stroke-linecap="round"/><path d="M-9-5C-6-10-3-10-2-8M1-7C4-12 7-11 8-8" fill="none" stroke="${MILK}" stroke-width="1.500" stroke-linecap="round"/>`,
  oreo: () => at(0, -9, '<ellipse cx="3" cy="0" rx="10" ry="11" fill="#1d1210"/><ellipse cx="0" cy="0" rx="10" ry="11" fill="#fff"/><ellipse cx="-3" cy="0" rx="10" ry="11" fill="#2d1c18"/><ellipse cx="-3" cy="0" rx="6.500" ry="7.500" fill="none" stroke="#54372f" stroke-width="1.600" stroke-dasharray="2 2"/>', 12),
  kitkat: () => [[-5, -10, -14], [5, -11, 10]].map(([x, y, r]) => at(x, y, `<rect x="-4.500" y="-13" width="9" height="25" rx="2" fill="${MILK}"/><rect x="1" y="-13" width="3.500" height="25" rx="1.700" fill="#6b3a1f"/><path d="M-2-9v17" stroke="#c48a5f" stroke-width="1.500" stroke-linecap="round"/>`, r)).join(''),
  gems: () => [[-8, -2, '#e0203d'], [0, -3, '#1f8fd1'], [8, -2, '#ffc21c'], [-4, -8, '#36a852'], [4, -8, '#f27a1a']].map(([x, y, c]) => `<ellipse cx="${x}" cy="${y}" rx="4.400" ry="3.400" fill="${c}"/><ellipse cx="${x - 1.200}" cy="${y - 1.200}" rx="1.300" ry=".8" fill="#fff" opacity=".8"/>`).join(''),
  ball: () => dot(0, -9, 10, '#8a4d2b') + '<path d="M6-17A10 10 0 0 1-4 0 10 10 0 0 0 6-17z" fill="#5a2d1c"/>' + dot(-4, -12, 1.500, '#d9a05a') + dot(1, -15, 1.400, '#d9a05a') + dot(-5, -6, 1.400, '#d9a05a') + dot(0, -9, 1.500, '#d9a05a'),
  biscuit: () => at(0, -10, '<path d="M-8-12H8l2 3-2 3 2 3-2 3 2 3-2 3 2 3-2 3H-8l-2-3 2-3-2-3 2-3-2-3 2-3-2-3z" fill="#c67f3d"/><path d="M-4-7h8M-4-2h8M-4 3h8" stroke="#8f521f" stroke-width="1.800" stroke-linecap="round"/>', 10),
  bean: () => [[-6, -3, 20], [5, -4, -30], [0, -10, 70]].map(([x, y, r]) => at(x, y, '<ellipse rx="6.500" ry="4.400" fill="#4a2413"/><path d="M-5 0C-2-2 2 2 5 0" fill="none" stroke="#a06a45" stroke-width="1.500"/>', r)).join(''),
  crumb: () => [[-8, -1, 3], [-2, -3, 4], [5, -2, 3.500], [9, -1, 2.200], [1, -7, 2.800]].map(([x, y, r]) => dot(x, y, r, '#b3172f')).join(''),
  rose: () => '<path d="M-13-3C-9-9-5-7-3-3-6 0-10 0-13-3zM13-3C9-9 5-7 3-3 6 0 10 0 13-3z" fill="#5d8f3a"/>' + dot(0, -8, 9.500, '#d8436c') + '<path d="M-9-9C-6-2 5-1 9-8A9.500 9.500 0 0 1-9-7z" fill="#ad2650"/><path d="M-5-10C-4-15 4-15 5-10 4-6-3-6-3-10 -2-12 2-12 2-10" fill="none" stroke="#ffc1d0" stroke-width="2" stroke-linecap="round"/>',
  pista: () => [[-8, -2, 20], [0, -3, -20], [8, -2, 50], [-3, -8, 80], [5, -8, 10]].map(([x, y, r]) => at(x, y, '<ellipse rx="5" ry="2.600" fill="#7fa33a"/><ellipse cy="-.8" rx="3.400" ry="1.200" fill="#b9d36f"/>', r)).join(''),
  coco: () => [[-8, -2, 20], [-1, -4, -35], [7, -2, 40], [-4, -8, 70], [4, -9, -10]].map(([x, y, r]) => at(x, y, '<path d="M-6 1C-3-3 3-3 6 1 3-.5-3-.5-6 1z" fill="#fff" stroke="#d9c7a4" stroke-width=".9"/>', r)).join(''),
  jamun: () => dot(0, -8, 9, '#8a3b16') + '<path d="M5-15A9 9 0 0 1-4 0 9 9 0 0 0 5-15z" fill="#5f230b"/>' + shine(-3, -12, 2.600),
  ladoo: () => dot(0, -9, 10, '#f58a12') + [[-5, -12], [0, -15], [4, -10], [-3, -6], [2, -4], [7, -7], [-7, -8]].map(([x, y]) => dot(x, y, 1.700, '#ffc04a')).join('') + dot(1, -10, 1.700, '#5d8f3a'),
  katli: () => at(0, -7, '<path d="M0-9 13 0 0 9-13 0z" fill="#c9a867"/><path d="M0-12 13-3 0 6-13-3z" fill="#f7eed8"/><path d="M0-8 7-3 0 2-7-3z" fill="#dfe3e6"/>'),
  heart: () => '<path d="M0 1C-14-8-11-20-4-19-1-19 0-16 0-15 0-16 1-19 4-19 11-20 14-8 0 1z" fill="#c3112f"/><path d="M-7-12C-7-15-5-16-4-16" stroke="#ff9fb1" stroke-width="2" stroke-linecap="round" fill="none"/>',
};

const look = text => {
  const hits = FLAVOURS.filter(([re]) => re.test(text)).map(x => x[1]), f = { ...(hits[0] || PLAIN) };
  f.tops = [...new Set([f.t, f.u || hits[1]?.t].filter(Boolean))];
  return f;
};
const seedOf = text => [...text].reduce((h, ch) => (h * 31 + ch.codePointAt(0)) >>> 0, 7);

// A point on the round edge of a cake. 0 degrees is right, 90 is the front.
const rim = (x, y, r, ry, deg) => [x + r * Math.cos(deg * Math.PI / 180), y + ry * Math.sin(deg * Math.PI / 180)];
function strip(x, top, r, ry, h, from, to, fill) {
  const [ax, ay] = rim(x, top, r, ry, from), [bx, by] = rim(x, top, r, ry, to);
  return `<path d="M${n1(ax)} ${n1(ay)}A${r} ${ry} 0 0 1 ${n1(bx)} ${n1(by)}v${h}A${r} ${ry} 0 0 0 ${n1(ax)} ${n1(ay + h)}z" ${fill}/>`;
}
const round = (x, top, r, ry, h, c) => strip(x, top, r, ry, h, 0, 180, `fill="${c}"`) + strip(x, top, r, ry, h, 0, 48, `fill="${dark(c, 0.24)}"`) + strip(x, top, r, ry, h, 146, 160, `fill="${light(c, 0.55)}"`);
const plate = (y = 160, r = 82) => `<ellipse cx="108" cy="${y + 9}" rx="${r + 2}" ry="15" fill="#3d0f22" opacity=".16"/><ellipse cx="100" cy="${y + 4}" rx="${r}" ry="16" fill="#d9ccd2"/><ellipse cx="100" cy="${y}" rx="${r}" ry="16" fill="#fff"/><ellipse cx="100" cy="${y}" rx="${r - 12}" ry="11.500" fill="#f1e9ec"/>`;
const swirl = c => `<path d="M-9-1C-9 5 9 5 9-1 9-6 5-6 5-9 5-13 2-14 0-17-1-13-5-13-5-9-5-6-9-6-9-1z" fill="${c}"/><path d="M9-1C9 5-1 4-2 3 4 2 5-3 2-8 2-11 1-14 0-17 2-14 5-13 5-9 5-6 9-6 9-1z" fill="${dark(c, 0.14)}"/>`;

function cake(f, seed, { top = 84, h = 70, r = 60, cut = true } = {}) {
  const ry = 17, x = 100, drips = [], c = f.c, icing = f.d || light(c, 0.3), open = [24, 98];
  let s = round(x, top, r, ry, h, c);
  if (f.d) {
    for (let d = 6, i = 0; d < 178; d += 13, i++) {
      const [px, py] = rim(x, top, r - 4, ry, d), len = 8 + ((seed >> (i % 13)) % 4) * 6;
      drips.push(`<path d="M${n1(px)} ${n1(py)}v${len}" stroke="${d < 45 ? dark(f.d, 0.25) : f.d}" stroke-width="13" stroke-linecap="round"/>`);
    }
    s += drips.join('');
  } else if (seed % 2) s += strip(x, top + h - 13, r + 0.5, ry, 8, 0, 180, `fill="${dark(c, 0.1)}" opacity=".55"`);
  s += `<ellipse cx="${x}" cy="${top}" rx="${r}" ry="${ry}" fill="${icing}"/><ellipse cx="${x - 3}" cy="${top - 1.500}" rx="${r - 7}" ry="${ry - 4}" fill="${light(icing, 0.18)}"/>`;
  if (cut) {
    const [ax, ay] = rim(x, top, r, ry, open[0]), [bx, by] = rim(x, top, r, ry, open[1]);
    const rows = f.rainbow ? ['#e8476a', '#f7a32b', '#ffd84a', '#62b95a', '#3f9fd8', '#7c62c4'].map(k => [k, 1 / 6])
      : [[icing, 0.1], [f.s, 0.24], [f.f, 0.09], [f.s, 0.24], [f.f, 0.09], [f.s, 0.24]];
    const face = (px, py, shade) => { let t = 0; return rows.map(([k, w]) => { const a = t * h, b = (t += w) * h; return `<path d="M${x} ${n1(top + a)}L${n1(px)} ${n1(py + a)}V${n1(py + b)}L${x} ${n1(top + b)}z" fill="${shade ? dark(k, 0.28) : k}"/>`; }).join(''); };
    s += `<path d="M${x} ${top + h}L${n1(bx)} ${n1(by + h)}A${r} ${ry} 0 0 0 ${n1(ax)} ${n1(ay + h)}z" fill="#e3d6db"/>`
      + face(ax, ay) + face(bx, by, true)
      + `<path d="M${n1(ax - 1.500)} ${n1(ay)}v${h}" stroke="${c}" stroke-width="4"/>`;
  }
  // Piped cream round the back edge, then the toppings in front of it.
  const back = [192, 222, 252, 282, 312, 342].map(d => rim(x, top - 1, r - 10, ry - 4, d));
  const deep = rgb(c)[0] < 0x9f, piped = f.pipe || (deep ? mix(c, '#d08a52', 0.5) : light(c, f.d ? 0.45 : 0.65));
  s += back.map(([px, py]) => at(px, py, swirl(piped))).join('');
  const spots = cut ? [[118, top - 5], [72, top + 1], [94, top + 1]] : [[122, top], [78, top + 1], [100, top + 6]];
  s += spots.map(([px, py], i) => at(px, py, TOPS[f.tops[i % f.tops.length]]())).join('');
  return s;
}

// A cheesecake slice: biscuit base, thick filling, glaze on top.
function slice(f) {
  const body = /^#(4|5|3)/.test(f.c) ? '#8a5a3f' : mix(f.c, '#fff3d2', 0.45), glaze = f.d || f.f;
  const side = (a, b, c) => `<path d="M34 ${108 + a}L132 ${128 + a}V${128 + b}L34 ${108 + b}z" fill="${c}"/>`;
  const end = (a, b, c) => `<path d="M132 ${128 + a}Q166 ${114 + a} 172 ${86 + a}V${86 + b}Q166 ${114 + b} 132 ${128 + b}z" fill="${c}"/>`;
  return side(0, 9, glaze) + side(8, 36, body) + side(36, 46, '#b9753a') + end(0, 9, dark(glaze, 0.25)) + end(8, 36, dark(body, 0.2)) + end(36, 46, '#85491f')
    + `<path d="M34 108 132 128Q166 114 172 86z" fill="${light(glaze, 0.16)}"/>`
    + [0.15, 0.5].map(t => `<path d="M${n1(46 + t * 100)} ${n1(111 + t * 20)}v${t === 0.5 ? 20 : 13}" stroke="${glaze}" stroke-width="9" stroke-linecap="round"/>`).join('')
    + at(148, 100, swirl('#fffaf0')) + at(120, 112, TOPS[f.tops[0]]()) + at(146, 88, TOPS[f.tops[1] || f.tops[0]]());
}

function pie(f) {
  const fill = f.d || f.c, crust = '#d9974f', bumps = [];
  for (let d = 0; d <= 180; d += 15) { const [x, y] = rim(100, 118, 72, 24, d); bumps.push(`<ellipse cx="${n1(x)}" cy="${n1(y)}" rx="11" ry="8" fill="${d < 50 ? '#b9753a' : '#e8ab63'}"/>`); }
  return `<path d="M28 118Q34 156 56 162 100 174 144 162 166 156 172 118z" fill="${crust}"/><path d="M134 165 144 162Q166 156 172 118L150 130z" fill="#a9652d"/>`
    + `<ellipse cx="100" cy="118" rx="76" ry="27" fill="#e8ab63"/><ellipse cx="100" cy="118" rx="64" ry="20" fill="${dark(fill, 0.2)}"/><ellipse cx="100" cy="120" rx="62" ry="17" fill="${fill}"/><ellipse cx="88" cy="116" rx="36" ry="8" fill="${light(fill, 0.22)}"/>`
    + bumps.join('') + [[70, 116], [100, 110], [130, 116], [86, 128], [116, 128]].map(([x, y], i) => at(x, y, i === 1 ? swirl('#fffaf0') : TOPS[f.tops[i % f.tops.length]]())).join('');
}

function iceCream(f, seed) {
  const cone = `<path d="M-13-12 0-46 13-12z" fill="#dd9a4c"/><path d="M4-34 13-12H2z" fill="#b87430"/><path d="M-8-24 6-14M-4-34 10-20M8-24-6-14" stroke="#a9652d" stroke-width="1.400"/>`;
  return cake({ ...f, d: light(f.d || f.f, 0.12), tops: [f.tops[0]] }, seed, { top: 92, h: 62 })
    + at(88, 88, cone, -14) + `<circle cx="88" cy="80" r="15" fill="${light(f.c, 0.2)}"/><path d="M97 68A15 15 0 0 1 80 93 15 15 0 0 0 97 68z" fill="${dark(f.c, 0.12)}"/>`;
}

const tiers = f => round(100, 108, 62, 16, 48, f.c) + `<ellipse cx="100" cy="108" rx="62" ry="16" fill="${light(f.c, 0.35)}"/>` + round(100, 62, 38, 11, 46, '#ffd257') + '<ellipse cx="100" cy="62" rx="38" ry="11" fill="#fff0b8"/>'
  + [0, 1, 2, 3, 4].map(i => dot(52 + i * 24, 138 + (i % 2) * 6, 4, ['#e0203d', '#1f8fd1', '#ffc21c', '#36a852', '#fff'][i])).join('') + at(100, 62, '<path d="M0-34 5-21 19-20 8-11 12 2 0-6-12 2-8-11-19-20-5-21z" fill="#e8476a"/><path d="M0-34 5-21 19-20 8-11 12 2 0-6z" fill="#b92450"/>');
const photoCake = () => '<path d="M26 112 100 84 174 112 100 144z" fill="#fff"/><path d="M26 112 100 144V172L26 138z" fill="#fbc6d0"/><path d="M174 112 100 144V172L174 138z" fill="#e794a8"/><path d="M48 112 100 92 152 112 100 135z" fill="#9fd3e0"/><path d="M62 117 84 104 98 114 112 106 138 118 100 135z" fill="#5d8f3a"/><ellipse cx="114" cy="104" rx="6" ry="3" fill="#ffd257"/>'
  + [[26, 112], [50, 122], [75, 133], [100, 144], [125, 133], [150, 122], [174, 112]].map(([x, y]) => at(x, y + 2, swirl('#fffaf0'))).join('');
const heartCake = () => '<path d="M100 172C20 136 26 84 62 84 84 84 98 98 100 108 102 98 116 84 138 84 174 84 180 136 100 172z" fill="#c22a52"/><path d="M100 150C20 114 26 70 62 70 84 70 98 84 100 94 102 84 116 70 138 70 174 70 180 114 100 150z" fill="#f48fa8"/><path d="M50 100C48 86 56 80 66 80" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".8"/>'
  + at(80, 118, TOPS.rose()) + at(118, 118, TOPS.rose()) + at(100, 132, TOPS.rose());

const pile = top => [[66, 152], [100, 158], [134, 152], [83, 132], [117, 132], [100, 112]].map(([x, y]) => at(x, y, `<g transform="scale(2)">${TOPS[top]()}</g>`)).join('');
function drink(f, hot) {
  if (hot) return '<path d="M142 104c26-6 30 34-4 34" fill="none" stroke="#fff" stroke-width="9"/><path d="M50 92H150Q150 156 116 160H84Q50 156 50 92z" fill="#fff"/><path d="M128 92H150Q150 156 116 160H106Q130 140 128 92z" fill="#e3d6db"/><ellipse cx="100" cy="92" rx="50" ry="13" fill="#f1e9ec"/>'
    + `<ellipse cx="100" cy="94" rx="43" ry="9.500" fill="${/coffee|caf/i.test(hot) ? '#8a5a3a' : '#c98545'}"/><path d="M84 72c-8-10 8-16 0-28M108 72c-8-10 8-16 0-28" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".75"/>`;
  const c = f.c;
  return `<path d="M112 70 126 22l14-4" fill="none" stroke="#e0203d" stroke-width="6" stroke-linecap="round"/><path d="M58 62H142L132 164Q100 174 68 164z" fill="#fff" opacity=".55"/><path d="M61 82H139L131 160Q100 169 69 160z" fill="${c}"/><path d="M118 82H139L131 160Q122 163 112 164z" fill="${dark(c, 0.18)}"/><ellipse cx="100" cy="82" rx="39" ry="9" fill="${light(c, 0.45)}"/><path d="M72 92 77 150" stroke="#fff" stroke-width="6" stroke-linecap="round" opacity=".6"/>` + at(84, 82, TOPS[f.tops[0]]());
}

export const topping = name => look(name).t;

export function draw(name, category = '') {
  const text = `${name} ${category}`, f = look(name), seed = seedOf(name);
  const body = /cheese ?cake/i.test(text) ? plate(162) + slice(f)
    : /\b(pie|tart)\b/i.test(name) ? plate(162) + pie(f)
    : /photo cake/i.test(name) ? plate(164) + photoCake()
    : /shape|heart cake/i.test(name) ? plate(164) + heartCake()
    : /3d|tier|custom/i.test(name) ? plate() + tiers(f)
    : /ice ?cream/i.test(text) ? plate() + iceCream(f, seed)
    : /cake|pastr(y|ies)|gateau/i.test(text) ? plate() + cake(f, seed)
    : /\b(tea|chai|coffee|cappuccino|latte|espresso)\b/i.test(name) && !/cold|iced/i.test(name) ? plate(162, 70) + drink(f, name)
    : /\b(lassi|juice|shake|milkshake|smoothie|mocktail|soda|sharbat|cold coffee|iced tea|falooda)\b/i.test(name) ? plate(164, 60) + drink(f)
    : /lad(d)?oo?|laddu|motichoor/i.test(name) ? plate(162) + pile('ladoo')
    : /gulab ?jamun/i.test(name) ? plate(162) + pile('jamun')
    : /barfi|burfi|katli|\bpeda\b/i.test(name) ? plate(162) + pile('katli') : '';
  const tall = body.includes('M112 70 126 22');
  return body && `<svg viewBox="${tall ? '0 12 200 176' : '8 34 184 152'}" aria-hidden="true" fill="none">${body}</svg>`;
}
