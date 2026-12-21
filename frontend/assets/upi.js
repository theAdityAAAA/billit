// Buttons that open a UPI app with the amount filled in. Used by the order page and the bill page.
export const phone = /Android|iPhone|iPad/i.test(navigator.userAgent);
const android = /Android/i.test(navigator.userAgent);
// name, Android package, iPhone link. iPhones have no "choose an app" list, so each app needs its own button.
export const APPS = [
  ['PhonePe', 'com.phonepe.app', 'phonepe://pay?'],
  ['Google Pay', 'com.google.android.apps.nbu.paisa.user', 'tez://upi/pay?'],
  ['Paytm', 'net.one97.paytm', 'paytmmp://pay?'],
];
export const appLink = (link, [name, pkg, ios]) => {
  const query = link.slice(link.indexOf('?') + 1);
  if (!android) return ios + query;
  // If the app is missing, Chrome comes back to this page instead of going to the Play Store.
  const back = encodeURIComponent(`${location.origin}${location.pathname}#no-${name.replace(' ', '')}`);
  return `intent://pay?${query}#Intent;scheme=upi;package=${pkg};S.browser_fallback_url=${back};end`;
};
