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
  [/lavender/i, { c: '#c9b6e8', s: '#b39ad9', f: CREAM, t: 'blueberry' }],
  [/mint/i, { c: '#a9e0c6', s: CHOC, f: CREAM, t: 'chip' }],
  [/lemon/i, { c: '#ffe766', s: '#f7d648', f: '#fff8d6', t: 'lemon' }],
  [/orange/i, { c: '#f79a3e', s: CHOC, f: '#8a4d2b', t: 'lemon' }],
  [/\bapple|cinnamon/i, { c: '#e6b87a', s: '#cf9048', f: CREAM, d: '#c98544', t: 'crumble' }],
  [/neopol|neapol/i, { c: '#f9b5c4', s: CHOC, f: CREAM, t: 'curl', u: 'strawberry' }],
  [/sprinkl/i, { c: '#f2559b', s: VANILLA, f: CREAM, t: 'gems' }],
  [/peanut/i, { c: '#dba65f', s: CHOC, f: CARAMEL, d: CARAMEL, t: 'nut' }],
  [/toffee/i, { c: '#c98544', s: '#a9652d', f: CREAM, d: '#8f521f', t: 'praline' }],
  [/mawa|tres lech/i, { c: '#f6dfae', s: '#eec987', f: '#fffaf0', t: 'pista' }],
  [/marble/i, { c: '#d9a864', s: CHOC, f: CREAM, t: 'curl' }],
  [/double trouble/i, { c: '#4a2215', s: DEEP, f: '#7b4326', d: '#2a110a', t: 'chip', pipe: MILK }],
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
  cherry: () => `<path d="M1-14C2-24 8-29 13-31" fill="none" stroke="#4f7d2c" stroke-width="2" stroke-linecap="round"/>${dot(0, -8, 8.5, '#c3112f')}<path d="M5-15A8.5 8.5 0 0 1-3 0 8.5 8.5 0 0 0 5-15z" fill="#8c0a22"/>${shine(-3, -11.5, 2.3)}`,
  strawberry: () => `<path d="M-9-13C-9-19 9-19 9-13 9-6 3 1 0 2-3 1-9-6-9-13z" fill="#e0203d"/><path d="M9-13C9-6 3 1 0 2 4-5 6-11 4-17 8-16 9-15 9-13z" fill="#b01230"/><path d="M-8-16-3-18-1-22 2-18 8-16 2-14-1-12-3-14z" fill="#4f8f2f"/><path d="M-5-9v1.5M-1-6v1.5M3-9v1.5M-2-11v1" stroke="#ffd98a" stroke-width="1.5" stroke-linecap="round"/>`,
  blueberry: () => [[-6, -4], [5, -4], [0, -11]].map(([x, y]) => dot(x, y, 5.6, '#474392') + dot(x + 1, y - 2.5, 1.8, '#2f2b6b') + shine(x - 2.4, y - 2.4, 1.3)).join(''),
  raspberry: () => berry('#d81f52', [[-5, -3], [0, -2], [5, -3], [-5, -8], [0, -7], [5, -8], [-3, -12], [3, -12]]),
  mango: () => [[-7, -3], [5, -4], [-1, -10]].map(([x, y]) => at(x, y, '<path d="M0-6 7-3 0 0-7-3z" fill="#ffc933"/><path d="M-7-3 0 0V6L-7 3z" fill="#f7a71b"/><path d="M7-3 0 0V6L7 3z" fill="#e98a0c"/>')).join(''),
  pineapple: () => '<ellipse cx="0" cy="-5" rx="12" ry="7" fill="#e8a413"/><ellipse cx="0" cy="-7" rx="12" ry="7" fill="#ffd545"/><ellipse cx="0" cy="-7" rx="4" ry="2.3" fill="#fff3c4"/><path d="M-8-9l4 1M8-9l-4 1M-7-4l4-1.5M7-4l-4-1.5" stroke="#e8a413" stroke-width="1.5" stroke-linecap="round"/>',
  banana: () => [[-5, -3], [5, -5]].map(([x, y]) => `<ellipse cx="${x}" cy="${y + 2}" rx="8" ry="4.6" fill="#dca93f"/><ellipse cx="${x}" cy="${y}" rx="8" ry="4.6" fill="#fff0b8"/><path d="M${x - 2} ${y}h4" stroke="#b98a3a" stroke-width="1.6" stroke-linecap="round"/>`).join(''),
  kiwi: () => '<ellipse cx="0" cy="-5" rx="9.5" ry="6" fill="#6d8f2b"/><ellipse cx="0" cy="-6.5" rx="9.5" ry="6" fill="#a9cf4b"/><ellipse cx="0" cy="-6.5" rx="3.4" ry="2" fill="#f0f7cf"/><path d="M-5-6.5h.1M5-6.5h.1M-3-9.5h.1M3-9.5h.1M-3-3.5h.1M3-3.5h.1" stroke="#33401a" stroke-width="1.7" stroke-linecap="round"/>',
  nut: () => [[-6, -3, -30], [5, -4, 25], [0, -9, 80]].map(([x, y, r]) => at(x, y, '<path d="M-7 0C-4-6 4-5 8 0 4 5-4 6-7 0z" fill="#c98544"/><path d="M-5 1C-1 3 3 3 7 0 4 5-4 6-5 1z" fill="#94572a"/>', r)).join(''),
  praline: () => [[-7, -2], [0, -4], [7, -2], [-3, -8], [4, -8]].map(([x, y], i) => at(x, y, `<path d="M-4 2-2-4 4-3 4 3z" fill="${i % 2 ? '#b9651a' : '#e39a34'}"/>`)).join(''),
  gold: () => [[-7, -2, 4], [1, -5, 5.5], [8, -2, 3.5]].map(([x, y, r]) => dot(x, y, r, '#e8a82c') + shine(x - r * 0.3, y - r * 0.35, r * 0.3)).join(''),
  chip: () => [[-7, -2], [1, -3], [8, -2], [-3, -8], [5, -8]].map(([x, y]) => at(x, y, `<path d="M-4 2C-4-2-1-2 0-6 1-2 4-2 4 2z" fill="${DEEP}"/>`)).join(''),
  curl: () => `<path d="M-10-3C-6-12-1-10 0-4M0-5C3-14 9-12 10-4M-5-9C-3-17 4-17 5-10" fill="none" stroke="#2a110a" stroke-width="4.5" stroke-linecap="round"/><path d="M-9-5C-6-10-3-10-2-8M1-7C4-12 7-11 8-8" fill="none" stroke="${MILK}" stroke-width="1.5" stroke-linecap="round"/>`,
  oreo: () => at(0, -9, '<ellipse cx="3" cy="0" rx="10" ry="11" fill="#1d1210"/><ellipse cx="0" cy="0" rx="10" ry="11" fill="#fff"/><ellipse cx="-3" cy="0" rx="10" ry="11" fill="#2d1c18"/><ellipse cx="-3" cy="0" rx="6.5" ry="7.5" fill="none" stroke="#54372f" stroke-width="1.6" stroke-dasharray="2 2"/>', 12),
  kitkat: () => [[-5, -10, -14], [5, -11, 10]].map(([x, y, r]) => at(x, y, `<rect x="-4.5" y="-13" width="9" height="25" rx="2" fill="${MILK}"/><rect x="1" y="-13" width="3.5" height="25" rx="1.7" fill="#6b3a1f"/><path d="M-2-9v17" stroke="#c48a5f" stroke-width="1.5" stroke-linecap="round"/>`, r)).join(''),
  gems: () => [[-8, -2, '#e0203d'], [0, -3, '#1f8fd1'], [8, -2, '#ffc21c'], [-4, -8, '#36a852'], [4, -8, '#f27a1a']].map(([x, y, c]) => `<ellipse cx="${x}" cy="${y}" rx="4.4" ry="3.4" fill="${c}"/><ellipse cx="${x - 1.2}" cy="${y - 1.2}" rx="1.3" ry=".8" fill="#fff" opacity=".8"/>`).join(''),
  ball: () => dot(0, -9, 10, '#8a4d2b') + '<path d="M6-17A10 10 0 0 1-4 0 10 10 0 0 0 6-17z" fill="#5a2d1c"/>' + dot(-4, -12, 1.5, '#d9a05a') + dot(1, -15, 1.4, '#d9a05a') + dot(-5, -6, 1.4, '#d9a05a') + dot(0, -9, 1.5, '#d9a05a'),
  biscuit: () => at(0, -10, '<path d="M-8-12H8l2 3-2 3 2 3-2 3 2 3-2 3 2 3-2 3H-8l-2-3 2-3-2-3 2-3-2-3 2-3-2-3z" fill="#c67f3d"/><path d="M-4-7h8M-4-2h8M-4 3h8" stroke="#8f521f" stroke-width="1.8" stroke-linecap="round"/>', 10),
  bean: () => [[-6, -3, 20], [5, -4, -30], [0, -10, 70]].map(([x, y, r]) => at(x, y, '<ellipse rx="6.5" ry="4.4" fill="#4a2413"/><path d="M-5 0C-2-2 2 2 5 0" fill="none" stroke="#a06a45" stroke-width="1.5"/>', r)).join(''),
  crumb: () => [[-8, -1, 3], [-2, -3, 4], [5, -2, 3.5], [9, -1, 2.2], [1, -7, 2.8]].map(([x, y, r]) => dot(x, y, r, '#b3172f')).join(''),
  rose: () => '<path d="M-13-3C-9-9-5-7-3-3-6 0-10 0-13-3zM13-3C9-9 5-7 3-3 6 0 10 0 13-3z" fill="#5d8f3a"/>' + dot(0, -8, 9.5, '#d8436c') + '<path d="M-9-9C-6-2 5-1 9-8A9.5 9.5 0 0 1-9-7z" fill="#ad2650"/><path d="M-5-10C-4-15 4-15 5-10 4-6-3-6-3-10 -2-12 2-12 2-10" fill="none" stroke="#ffc1d0" stroke-width="2" stroke-linecap="round"/>',
  pista: () => [[-8, -2, 20], [0, -3, -20], [8, -2, 50], [-3, -8, 80], [5, -8, 10]].map(([x, y, r]) => at(x, y, '<ellipse rx="5" ry="2.6" fill="#7fa33a"/><ellipse cy="-.8" rx="3.4" ry="1.2" fill="#b9d36f"/>', r)).join(''),
  coco: () => [[-8, -2, 20], [-1, -4, -35], [7, -2, 40], [-4, -8, 70], [4, -9, -10]].map(([x, y, r]) => at(x, y, '<path d="M-6 1C-3-3 3-3 6 1 3-.5-3-.5-6 1z" fill="#fff" stroke="#d9c7a4" stroke-width=".9"/>', r)).join(''),
  lemon: () => '<path d="M-12-2A12 12 0 0 1 12-2z" fill="#f2b91d"/><path d="M-9.5-2A9.5 9.5 0 0 1 9.5-2z" fill="#fff3b0"/><path d="M0-2V-11M0-2-7-8M0-2 7-8" stroke="#f2b91d" stroke-width="1.6" stroke-linecap="round"/>',
  crumble: () => [[-8, -2, 4], [0, -3, 5], [8, -2, 4], [-4, -8, 4], [4, -8, 3.5]].map(([x, y, r], i) => dot(x, y, r, i % 2 ? '#b9753a' : '#e0a458')).join(''),
  jamun: () => dot(0, -8, 9, '#8a3b16') + '<path d="M5-15A9 9 0 0 1-4 0 9 9 0 0 0 5-15z" fill="#5f230b"/>' + shine(-3, -12, 2.6),
  ladoo: () => dot(0, -9, 10, '#f58a12') + [[-5, -12], [0, -15], [4, -10], [-3, -6], [2, -4], [7, -7], [-7, -8]].map(([x, y]) => dot(x, y, 1.7, '#ffc04a')).join('') + dot(1, -10, 1.7, '#5d8f3a'),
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
const plate = (y = 160, r = 82) => `<ellipse cx="108" cy="${y + 9}" rx="${r + 2}" ry="15" fill="#3d0f22" opacity=".16"/><ellipse cx="100" cy="${y + 4}" rx="${r}" ry="16" fill="#d9ccd2"/><ellipse cx="100" cy="${y}" rx="${r}" ry="16" fill="#fff"/><ellipse cx="100" cy="${y}" rx="${r - 12}" ry="11.5" fill="#f1e9ec"/>`;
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
  s += `<ellipse cx="${x}" cy="${top}" rx="${r}" ry="${ry}" fill="${icing}"/><ellipse cx="${x - 3}" cy="${top - 1.5}" rx="${r - 7}" ry="${ry - 4}" fill="${light(icing, 0.18)}"/>`;
  if (cut) {
    const [ax, ay] = rim(x, top, r, ry, open[0]), [bx, by] = rim(x, top, r, ry, open[1]);
    const rows = f.rainbow ? ['#e8476a', '#f7a32b', '#ffd84a', '#62b95a', '#3f9fd8', '#7c62c4'].map(k => [k, 1 / 6])
      : [[icing, 0.1], [f.s, 0.24], [f.f, 0.09], [f.s, 0.24], [f.f, 0.09], [f.s, 0.24]];
    const face = (px, py, shade) => { let t = 0; return rows.map(([k, w]) => { const a = t * h, b = (t += w) * h; return `<path d="M${x} ${n1(top + a)}L${n1(px)} ${n1(py + a)}V${n1(py + b)}L${x} ${n1(top + b)}z" fill="${shade ? dark(k, 0.28) : k}"/>`; }).join(''); };
    s += `<path d="M${x} ${top + h}L${n1(bx)} ${n1(by + h)}A${r} ${ry} 0 0 0 ${n1(ax)} ${n1(ay + h)}z" fill="#e3d6db"/>`
      + face(ax, ay) + face(bx, by, true)
      + `<path d="M${n1(ax - 1.5)} ${n1(ay)}v${h}" stroke="${c}" stroke-width="4"/>`;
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
  const cone = `<path d="M-13-12 0-46 13-12z" fill="#dd9a4c"/><path d="M4-34 13-12H2z" fill="#b87430"/><path d="M-8-24 6-14M-4-34 10-20M8-24-6-14" stroke="#a9652d" stroke-width="1.4"/>`;
  return cake({ ...f, d: light(f.d || f.f, 0.12), tops: [f.tops[0]] }, seed, { top: 92, h: 62 })
    + at(88, 88, cone, -14) + `<circle cx="88" cy="80" r="15" fill="${light(f.c, 0.2)}"/><path d="M97 68A15 15 0 0 1 80 93 15 15 0 0 0 97 68z" fill="${dark(f.c, 0.12)}"/>`;
}

const tiers = f => round(100, 108, 62, 16, 48, f.c) + `<ellipse cx="100" cy="108" rx="62" ry="16" fill="${light(f.c, 0.35)}"/>` + round(100, 62, 38, 11, 46, '#ffd257') + '<ellipse cx="100" cy="62" rx="38" ry="11" fill="#fff0b8"/>'
  + [0, 1, 2, 3, 4].map(i => dot(52 + i * 24, 138 + (i % 2) * 6, 4, ['#e0203d', '#1f8fd1', '#ffc21c', '#36a852', '#fff'][i])).join('') + at(100, 62, '<path d="M0-34 5-21 19-20 8-11 12 2 0-6-12 2-8-11-19-20-5-21z" fill="#e8476a"/><path d="M0-34 5-21 19-20 8-11 12 2 0-6z" fill="#b92450"/>');
const photoCake = () => '<path d="M26 112 100 84 174 112 100 144z" fill="#fff"/><path d="M26 112 100 144V172L26 138z" fill="#fbc6d0"/><path d="M174 112 100 144V172L174 138z" fill="#e794a8"/><path d="M48 112 100 92 152 112 100 135z" fill="#9fd3e0"/><path d="M62 117 84 104 98 114 112 106 138 118 100 135z" fill="#5d8f3a"/><ellipse cx="114" cy="104" rx="6" ry="3" fill="#ffd257"/>'
  + [[26, 112], [50, 122], [75, 133], [100, 144], [125, 133], [150, 122], [174, 112]].map(([x, y]) => at(x, y + 2, swirl('#fffaf0'))).join('');
const heartCake = () => '<path d="M100 172C20 136 26 84 62 84 84 84 98 98 100 108 102 98 116 84 138 84 174 84 180 136 100 172z" fill="#c22a52"/><path d="M100 150C20 114 26 70 62 70 84 70 98 84 100 94 102 84 116 70 138 70 174 70 180 114 100 150z" fill="#f48fa8"/><path d="M50 100C48 86 56 80 66 80" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".8"/>'
  + at(80, 118, TOPS.rose()) + at(118, 118, TOPS.rose()) + at(100, 132, TOPS.rose());

// ---------- small bakes ----------
const top1 = (f, x, y, size = 1) => at(x, y, `<g transform="scale(${size})">${TOPS[f.tops[0]]()}</g>`);
const deepBrown = c => rgb(c)[0] < 0x70;

// A cupcake has piped cream; a muffin has a baked dome.
function cupcake(f, muffin) {
  const paper = muffin ? '#c98f56' : deepBrown(f.s) ? '#8a4d2b' : f.s, cream = deepBrown(f.c) ? mix(f.c, '#8a4d2b', 0.35) : f.c;
  const cup = `<path d="M56 112H144L130 166Q100 176 70 166z" fill="${paper}"/><path d="M122 112H144L130 166Q123 169 114 170z" fill="${dark(paper, 0.22)}"/>`
    + [66, 78, 90, 102, 114, 126].map((x, i) => `<path d="M${x} 114 ${n1(100 + (x - 100) * 0.74)} ${i % 5 ? 170 : 167}" stroke="${dark(paper, 0.25)}" stroke-width="2"/>`).join('');
  if (muffin) {
    const dome = deepBrown(f.c) ? f.c : mix(f.c, '#d9974f', 0.5), bits = { blueberry: '#474392', strawberry: '#e0203d', nut: '#94572a', praline: '#8f521f', pista: '#7fa33a', curl: DEEP, chip: MILK }[f.t] || CHOC;
    return cup + `<path d="M46 110C40 74 66 54 100 54S160 74 154 110C148 124 52 124 46 110z" fill="${dome}"/><path d="M128 60C150 68 157 88 154 110 151 118 130 120 112 121 138 108 142 84 128 60z" fill="${dark(dome, 0.2)}"/><path d="M62 84C68 70 80 65 90 64" stroke="${light(dome, 0.5)}" stroke-width="5" stroke-linecap="round"/>`
      + [[74, 94], [96, 76], [118, 90], [92, 106], [132, 106], [64, 110], [112, 66]].map(([x, y]) => dot(x, y, 5, bits) + shine(x - 1.5, y - 1.7, 1.2)).join('');
  }
  const layer = (y, r, h) => `<path d="M${100 - r} ${y}C${100 - r - 6} ${y - h} ${100 + r + 6} ${y - h} ${100 + r} ${y} ${100 + r + 4} ${y + 14} ${100 - r - 4} ${y + 14} ${100 - r} ${y}z" fill="${cream}"/><path d="M${100 + r} ${y}C${100 + r + 4} ${y + 14} ${100 + r * 0.1} ${y + 14} ${100 - r * 0.3} ${y + 9} ${100 + r * 0.5} ${y + 6} ${100 + r * 0.7} ${y - h * 0.4} ${100 + r * 0.5} ${y - h * 0.62} ${100 + r * 0.9} ${y - h * 0.5} ${100 + r} ${y - 6} ${100 + r} ${y}z" fill="${dark(cream, 0.14)}"/>`;
  return cup + layer(108, 52, 26) + layer(88, 39, 24) + layer(70, 25, 22) + `<path d="M68 100C72 96 80 94 86 94M76 80C80 77 86 76 90 76" stroke="${light(cream, 0.6)}" stroke-width="4" stroke-linecap="round"/>` + top1(f, 100, 62, 1.3);
}

function donut(f, filled, hot) {
  const dough = '#e0a458', glaze = hot ? '#e8b368' : /cinnamon/i.test(filled) ? '#d9a05a' : f.c;
  const ring = `<ellipse cx="100" cy="128" rx="74" ry="40" fill="${dough}"/><path d="M174 128C174 152 141 168 100 168 92 168 84 167 77 166 124 164 158 148 160 106 169 112 174 120 174 128z" fill="#b9753a"/>`;
  const ice = `<path d="M30 116C30 92 62 76 100 76S170 92 170 116C170 128 162 124 156 132 150 140 142 132 134 139 126 146 116 138 106 143 96 148 88 139 78 142 68 145 64 134 54 135 44 136 30 128 30 116z" fill="${glaze}"/><path d="M46 110C52 96 72 88 88 87" stroke="${light(glaze, 0.55)}" stroke-width="6" stroke-linecap="round"/>`;
  if (hot) return ring + `<path d="M30 118C30 92 62 76 100 76S170 92 170 118 138 146 100 146 30 138 30 118z" fill="${glaze}"/><ellipse cx="100" cy="102" rx="38" ry="15" fill="#b9753a"/><ellipse cx="100" cy="104" rx="33" ry="11.5" fill="#6b3a1f"/><path d="M78 104C86 97 96 110 104 102 110 97 118 101 122 105" stroke="#e8c9a4" stroke-width="4" stroke-linecap="round"/><path d="M88 82c-7-9 7-14 0-25M112 82c-7-9 7-14 0-25" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".8"/>`;
  if (/filled/i.test(filled)) return ring + ice + `<ellipse cx="100" cy="104" rx="20" ry="9" fill="${dark(f.f === '#ffffff' ? glaze : f.d || f.f, 0.12)}"/><g transform="translate(100 104) scale(1.5)">${swirl(/mango/i.test(filled) ? '#ffc933' : /strawberry/i.test(filled) ? '#e0203d' : /white/i.test(filled) ? '#fffaf0' : '#8a4d2b')}</g>`;
  const hole = `<ellipse cx="100" cy="112" rx="24" ry="12" fill="${dark(glaze, 0.3)}"/><path d="M76 112A24 12 0 0 1 124 112C118 106 110 105 100 105S82 106 76 112z" fill="#b9753a"/><ellipse cx="100" cy="116" rx="17" ry="7" fill="#f1e9ec"/>`;
  const sprinkles = [[52, 112, 20], [70, 96, -30], [96, 88, 60], [124, 92, 10], [146, 106, -50], [136, 126, 30], [110, 134, -20], [80, 132, 45], [58, 126, -60]];
  const colours = /rainbow/i.test(filled) ? ['#ffd84a', '#3f9fd8', '#fff', '#62b95a', '#f7a32b'] : /oreo/i.test(filled) ? [DEEP, '#fff', '#2d1c18'] : /cinnamon/i.test(filled) ? ['#fff3d2', '#a9652d'] : /caramel/i.test(filled) ? ['#8f521f', '#ffe3a8'] : [CREAM, '#d08a52'];
  return ring + ice + hole + (/swirl|ring|trouble/i.test(filled)
    ? `<path d="M40 108 60 132M58 94 84 136M84 84 92 98M116 84 110 99M128 88 116 138M146 94 140 132M162 106 154 128" stroke="${colours[0]}" stroke-width="4.5" stroke-linecap="round"/>`
    : sprinkles.map(([x, y, r], i) => at(x, y, `<rect x="-5" y="-2" width="10" height="4" rx="2" fill="${colours[i % colours.length]}"/>`, r)).join(''));
}

function macaron(f, x = 100, y = 118, s = 1, tall = false) {
  const c = f.c, h = tall ? 22 : 30, shell = '<path d="M-58 0C-58-' + (h + 10) + ' 58-' + (h + 10) + ' 58 0z"';
  return at(x, y, `<g transform="scale(${s})"><path d="M-58 22C-58 ${h + 26} 58 ${h + 26} 58 22z" fill="${dark(c, 0.16)}"/><rect x="-61" y="16" width="122" height="9" rx="4.5" fill="${light(c, 0.25)}"/><rect x="-54" y="4" width="108" height="14" rx="5" fill="${deepBrown(c) ? '#8a4d2b' : light(f.f, 0.2)}"/><rect x="-61" y="-3" width="122" height="9" rx="4.5" fill="${light(c, 0.25)}"/>${shell} fill="${c}"/><path d="M58 0C58-20 34-28 12-30 34-22 40-10 38 0z" fill="${dark(c, 0.14)}"/><path d="M-42-12C-34-22-18-25-8-25" stroke="${light(c, 0.6)}" stroke-width="5" stroke-linecap="round"/></g>`);
}
const macarons = f => macaron(f, 116, 138, 0.72) + macaron({ ...f, c: light(f.c, 0.18) }, 84, 96, 0.72) + top1(f, 150, 166, 0.9);
const giantMacaron = f => macaron(f, 100, 118, 1.250, true) + [[66, 95], [88, 89], [112, 89], [134, 95]].map(([x, y], i) => i % 2 ? at(x, y, swirl('#fffaf0')) : at(x, y, `<g transform="scale(1.2)">${TOPS[f.tops[(i / 2) % f.tops.length]]()}</g>`)).join('');

function brownie(f) {
  const c = '#6b3520', slab = (y, k) => `<path d="M30 ${y}L100 ${y - 28} 170 ${y} 100 ${y + 28}z" fill="${light(k, 0.1)}"/><path d="M30 ${y}L100 ${y + 28}v24L30 ${y + 24}z" fill="${k}"/><path d="M170 ${y}L100 ${y + 28}v24L170 ${y + 24}z" fill="${dark(k, 0.4)}"/>`;
  const glaze = f.d && f.d !== DEEP && f.d !== CHOC && f.d !== '#2a110a' ? `<path d="M30 98 100 70 170 98 100 126z" fill="${f.d}"/>` + [[52, 107, 10], [76, 117, 16], [122, 117, 12], [148, 107, 17]].map(([x, y, l]) => `<path d="M${x} ${y}v${l}" stroke="${x > 100 ? dark(f.d, 0.2) : f.d}" stroke-width="10" stroke-linecap="round"/>`).join('') : '';
  return slab(130, dark(c, 0.15)) + slab(98, c) + glaze + [[62, 100], [100, 88], [138, 100], [100, 114]].map(([x, y], i) => top1({ tops: [f.tops[i % f.tops.length]] }, x, y)).join('');
}

// Layers seen through a clear glass, or a clear box.
function glass(f) {
  const base = deepBrown(f.s) ? f.s : '#b9753a', band = (a, b, k) => `<path d="M${n1(56 + a * 14)} ${n1(84 + a * 80)}H${n1(144 - a * 14)}L${n1(144 - b * 14)} ${n1(84 + b * 80)}H${n1(56 + b * 14)}z" fill="${k}"/>`;
  return '<path d="M50 62H150L134 166Q100 176 66 166z" fill="#fff" opacity=".6"/>' + band(0, 0.24, '#fffaf0') + band(0.24, 0.48, f.c) + band(0.48, 0.72, f.f === CREAM || f.f === '#ffffff' ? light(f.c, 0.55) : f.f) + band(0.72, 1, base)
    + '<path d="M124 84H144L130 164H116z" fill="#3d0f22" opacity=".14"/><ellipse cx="100" cy="84" rx="44" ry="10" fill="#fff"/><path d="M62 76 74 158" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".75"/>' + at(78, 84, swirl('#fffaf0')) + at(122, 84, swirl('#fffaf0')) + top1(f, 100, 88, 1.4);
}
function tub(f) {
  return `<path d="M24 104 100 76 176 104 100 136z" fill="#fff" opacity=".7"/><path d="M24 104 100 136V172L34 140z" fill="${light(f.s, 0.1)}"/><path d="M176 104 100 136V172L166 140z" fill="${dark(f.s, 0.2)}"/><path d="M27 114 100 146 173 114 171 122 100 155 29 122z" fill="#fffaf0"/><path d="M34 104 100 80 166 104 100 130z" fill="${f.c}"/><path d="M46 103 100 84 122 92 70 112z" fill="${light(f.c, 0.35)}"/><path d="M30 108 36 138" stroke="#fff" stroke-width="4" stroke-linecap="round" opacity=".7"/>`
    + [[66, 106], [100, 94], [134, 106], [100, 120]].map(([x, y], i) => top1({ tops: [f.tops[i % f.tops.length]] }, x, y)).join('');
}
function mousseCup(f) {
  const cream = deepBrown(f.c) ? '#8a4d2b' : f.c;
  return '<path d="M142 108c28-6 30 34-6 34" stroke="#37190f" stroke-width="10"/><path d="M52 98H148Q148 154 116 164H84Q52 154 52 98z" fill="#4a2215"/><path d="M126 98H148Q148 154 116 164H104Q130 142 126 98z" fill="#2a110a"/><path d="M62 108C63 124 68 138 76 146" stroke="#8a5a3f" stroke-width="5" stroke-linecap="round"/><ellipse cx="100" cy="98" rx="48" ry="12" fill="#2a110a"/>'
    + at(100, 96, `<g transform="scale(4.3 3.3)">${swirl(cream)}</g>`) + top1(f, 72, 98) + top1(f, 130, 98);
}
function wellCake(f) {
  const c = /red velvet/i.test(f.name) ? '#b3172f' : f.c;
  return round(100, 100, 66, 22, 50, c) + [[44, 22], [66, 30], [92, 18], [118, 28], [142, 20]].map(([x, l]) => `<path d="M${x} ${n1(100 + 20 * Math.sqrt(1 - ((x - 100) / 66) ** 2))}v${l}" stroke="${f.gloss}" stroke-width="12" stroke-linecap="round"/>`).join('')
    + `<ellipse cx="100" cy="100" rx="66" ry="22" fill="${f.gloss}"/><path d="M48 96C58 87 74 84 86 83" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".6"/><ellipse cx="100" cy="101" rx="26" ry="9" fill="${dark(f.gloss, 0.45)}"/><ellipse cx="100" cy="103" rx="22" ry="6.5" fill="${f.well}"/>` + top1(f, 58, 106) + top1(f, 142, 106);
}
// A chocolate dome, broken open so the filling shows.
function burst(f) {
  return `<path d="M40 150C36 92 62 58 100 58S164 92 160 150Q100 176 40 150z" fill="${deepBrown(f.c) ? f.c : '#5a2d1c'}"/><path d="M128 66C152 80 163 112 160 150 148 156 134 159 120 161 144 134 148 92 128 66z" fill="#37190f" opacity=".55"/><path d="M66 122 76 98 92 106 102 88 116 104 132 98 136 124 124 142 100 138 82 146z" fill="${f.f === CREAM ? '#fff6e6' : f.f}"/><path d="M74 124 84 110 98 116 108 102 120 114 128 110 130 124 118 134 98 130 84 137z" fill="${f.s}"/><path d="M56 104C60 88 70 78 80 74" stroke="#b98a6a" stroke-width="5" stroke-linecap="round"/>`
    + top1(f, 100, 64, 1.2) + top1(f, 52, 166) + top1(f, 150, 164);
}
const lava = () => round(94, 100, 46, 13, 48, '#6b3520') + '<ellipse cx="94" cy="100" rx="46" ry="13" fill="#8a4d2b"/><path d="M72 98C78 92 90 91 96 91M104 103H120M80 106H92" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".75"/><path d="M92 112C104 108 120 110 126 104L138 150C158 152 168 160 156 166 130 174 96 170 88 162 82 154 96 150 92 112z" fill="#37190f"/><path d="M104 120C108 134 106 148 112 158M122 156C130 160 142 160 148 160" stroke="#8a4d2b" stroke-width="4" stroke-linecap="round"/>';
const pizza = () => {
  const cols = ['#e0a458', '#3a1a10', '#ffc9d8', '#fffaf0', '#b9753a', '#f2cf7a'], bits = ['#fff3d2', '#fff', '#3f9fd8', DEEP, '#ffd84a', '#e0203d'];
  const p = (d, r = 1) => `${n1(100 + 74 * r * Math.cos(d * Math.PI / 180))} ${n1(116 + 42 * r * Math.sin(d * Math.PI / 180))}`;
  return '<ellipse cx="100" cy="126" rx="84" ry="48" fill="#b9753a"/><ellipse cx="100" cy="118" rx="84" ry="48" fill="#e0a458"/>' + cols.map((k, i) => `<path d="M100 116L${p(i * 60 - 20)}A74 42 0 0 1 ${p(i * 60 + 40)}z" fill="${k}" stroke="#e0a458" stroke-width="2"/>` + [[0, 0.5], [18, 0.78], [-18, 0.78], [4, 0.86]].map(([a, r]) => { const [x, y] = p(i * 60 + 10 + a, r).split(' '); return dot(+x, +y, 3.6, bits[i]); }).join('')).join('');
};

// The category matters most here: "Strawberry" alone could be a tart, a donut or a macaron.
function smallBake(name, category, f) {
  const text = `${name} ${category}`;
  if (/cup ?cakes?$/i.test(name) || /cup ?cake/i.test(category)) return plate(161, 64) + cupcake(f);
  if (/muffin/i.test(text)) return plate(161, 64) + cupcake(f, true);
  if (/do(ugh)?nut/i.test(text)) return plate(158) + donut(f, name, /coffee/i.test(name));
  if (/giant macaron|macaron cake/i.test(text)) return plate(160) + giantMacaron(f);
  if (/macaron/i.test(text)) return plate(160) + macarons(f);
  if (/brownie/i.test(text)) return plate(158) + brownie(f);
  if (/pizza/i.test(name) && /cookie|dessert|choc/i.test(name)) return plate(150) + pizza();
  if (/glass|\bjar\b/i.test(text)) return plate(161, 60) + glass(f);
  if (/\btub\b/i.test(text)) return plate(160) + tub(f);
  if (/cup mousse|mousse cup/i.test(text)) return plate(162) + mousseCup(f);
  if (/well cake/i.test(text)) return plate(160) + wellCake({ ...f, name, gloss: /white|red velvet/i.test(name) ? '#fffaf0' : /nutella/i.test(name) ? '#6b3a1f' : /triple/i.test(name) ? '#7b4326' : '#2a110a', well: /white|red velvet/i.test(name) ? '#c2183c' : /triple/i.test(name) ? '#fffaf0' : '#8a4d2b' });
  if (/burst/i.test(text)) return plate(160) + burst(f);
  if (/lava/i.test(name)) return plate(158) + lava();
  return '';
}

const pile = top => [[66, 152], [100, 158], [134, 152], [83, 132], [117, 132], [100, 112]].map(([x, y]) => at(x, y, `<g transform="scale(2)">${TOPS[top]()}</g>`)).join('');
function drink(f, hot) {
  if (hot) return '<path d="M142 104c26-6 30 34-4 34" fill="none" stroke="#fff" stroke-width="9"/><path d="M50 92H150Q150 156 116 160H84Q50 156 50 92z" fill="#fff"/><path d="M128 92H150Q150 156 116 160H106Q130 140 128 92z" fill="#e3d6db"/><ellipse cx="100" cy="92" rx="50" ry="13" fill="#f1e9ec"/>'
    + `<ellipse cx="100" cy="94" rx="43" ry="9.5" fill="${/coffee|caf/i.test(hot) ? '#8a5a3a' : '#c98545'}"/><path d="M84 72c-8-10 8-16 0-28M108 72c-8-10 8-16 0-28" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".75"/>`;
  const c = f.c;
  return `<path d="M112 70 126 22l14-4" fill="none" stroke="#e0203d" stroke-width="6" stroke-linecap="round"/><path d="M58 62H142L132 164Q100 174 68 164z" fill="#fff" opacity=".55"/><path d="M61 82H139L131 160Q100 169 69 160z" fill="${c}"/><path d="M118 82H139L131 160Q122 163 112 164z" fill="${dark(c, 0.18)}"/><ellipse cx="100" cy="82" rx="39" ry="9" fill="${light(c, 0.45)}"/><path d="M72 92 77 150" stroke="#fff" stroke-width="6" stroke-linecap="round" opacity=".6"/>` + at(84, 82, TOPS[f.tops[0]]());
}

export const topping = name => look(name).t;

export function draw(name, category = '') {
  const text = `${name} ${category}`, f = look(name), seed = seedOf(name);
  const body = smallBake(name, category, f) || (/cheese ?cake/i.test(text) ? plate(162) + slice(f)
    : /\b(pie|tart)\b/i.test(name) || /\btarts?\b/i.test(category) ? plate(162) + pie(f)
    : /photo cake/i.test(name) ? plate(164) + photoCake()
    : /shape|heart cake/i.test(name) ? plate(164) + heartCake()
    : /3d|tier|custom/i.test(name) ? plate() + tiers(f)
    : /ice ?cream/i.test(text) ? plate() + iceCream(f, seed)
    : /cake|pastr(y|ies)|gateau/i.test(text) ? plate() + cake(f, seed)
    : /\b(tea|chai|coffee|cappuccino|latte|espresso)\b/i.test(name) && !/cold|iced/i.test(name) ? plate(162, 70) + drink(f, name)
    : /\b(lassi|juice|shake|milkshake|smoothie|mocktail|soda|sharbat|cold coffee|iced tea|falooda)\b/i.test(name) ? plate(164, 60) + drink(f)
    : /lad(d)?oo?|laddu|motichoor/i.test(name) ? plate(162) + pile('ladoo')
    : /gulab ?jamun/i.test(name) ? plate(162) + pile('jamun')
    : /barfi|burfi|katli|\bpeda\b/i.test(name) ? plate(162) + pile('katli') : '');
  const tall = body.includes('M112 70 126 22');
  return body && `<svg viewBox="${tall ? '0 12 200 176' : '8 34 184 152'}" aria-hidden="true" fill="none">${body}</svg>`;
}
