// What shops pay for Billit: free at first, then a price for each month.
export const FREE_MONTHS = 3;
export const PRICE = 10_500;                  // paise a month (₹105)
export const CHOICES = [1, 3, 6, 12];         // how many months can be paid at once
export const WARN_DAYS = 7;                   // start reminding this long before the end
const DAY = 86_400_000, IST = 5.5 * 3_600_000;

// The end of the day, India time, that is n months after ms. 31 January plus a month is the last day of February.
export function addMonths(ms, n) {
  const d = new Date(ms + IST), y = d.getUTCFullYear(), m = d.getUTCMonth() + n;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return Date.UTC(y, m, Math.min(d.getUTCDate(), last)) - IST + DAY - 1;
}
// 0 means the shop has never paid, so it is still on its free months.
export const paidUntil = s => s.paid_until || addMonths(s.created_at, FREE_MONTHS);
export const timeIsUp = (s, now = Date.now()) => now > paidUntil(s);
export const daysLeft = (s, now = Date.now()) => Math.max(0, Math.ceil((paidUntil(s) - now) / DAY));
