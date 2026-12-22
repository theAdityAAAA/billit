// Keeps every cookie a response sets, and drops the ones it clears, like a browser does.
export function keep(cookie, res) {
  const jar = new Map(cookie ? cookie.split('; ').map(c => c.split(/=(.*)/s).slice(0, 2)) : []);
  for (const c of res.headers.getSetCookie()) {
    const [k, v] = c.split(';')[0].split(/=(.*)/s);
    if (v) jar.set(k, v); else jar.delete(k);
  }
  return [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
}
