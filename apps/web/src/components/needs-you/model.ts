export const snoozeUntil = (now: number) => now + 2 * 60 * 60 * 1000;

export function projectStyle(name: string) {
  let hash = 0;
  for (const c of name) hash = (Math.imul(hash, 31) + c.charCodeAt(0)) >>> 0;
  const hue = Math.round((hash * 137.508) % 360);
  return {
    color: "light-dark(oklch(46% .14 " + hue + "), oklch(80% .14 " + hue + "))",
    icon: hash % 5,
  };
}

export function isSnoozed(until: unknown, now: number) {
  return typeof until === "number" && until > now && until <= snoozeUntil(now);
}
