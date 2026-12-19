// Turns a typed or pasted menu into items. Used by the owner app and its tests.

const PRICE = String.raw`(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d{1,2})?)\s*(?:\/-|\/|rs\.?)?`;
const tidy = s => s.replace(/(\d),(?=\d{3}(?!\d))/g, '$1').trim();      // 1,200 becomes 1200

// "500 g 450, 1 kg 850" or just "60"
export function parsePrices(text) {
  const out = [];
  for (const part of tidy(text).split(/[,;]/).map(s => s.trim()).filter(Boolean)) {
    const m = new RegExp(`^(.*?)[\\s:=-]*${PRICE}$`, 'i').exec(part);
    if (!m) return null;
    out.push({ label: m[1].trim(), price: Number(m[2]) });
  }
  return out;
}
export const showPrices = variants => variants.map(v => `${v.label} ${v.price ?? ''}`.trim()).join(', ');

// A line without a price is a category. "Name - prices" or "Name 60" is an item.
export function parseMenu(text) {
  const items = [];
  let category = 'Menu';
  for (const raw of text.split(/\r?\n/)) {
    const line = tidy(raw).replace(/^[•*·]\s*/, '');
    if (!line) continue;
    const diet = /\beggless\b/i.test(line) ? 'eggless' : '';
    const split = /^(.+?)\s*(?:\||\t|\s[-–—]\s|:\s)\s*(.*\d.*)$/.exec(line);
    const listed = split && parsePrices(split[2]);
    const single = new RegExp(`^(.*[^\\s\\d.].*?)[\\s.]+${PRICE}$`, 'i').exec(line);
    if (listed) items.push({ category, name: split[1].trim(), description: '', diet, variants: listed });
    else if (single) items.push({ category, name: single[1].replace(/[\s.]+(?:rs|inr|₹)\.?$/i, '').replace(/[\s.]+$/, ''), description: '', diet, variants: [{ label: '', price: Number(single[2]) }] });
    else if (/\d/.test(line) && split) items.push({ category, name: line, description: '', diet, variants: [] });      // price not understood: owner fixes it
    else category = line.replace(/:$/, '').trim();
  }
  return items;
}
