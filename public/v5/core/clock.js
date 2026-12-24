// App v5: the one way a time of day is written on Home and Post. Pure: no DOM, no clock.

/** '18:30' -> '6:30 pm'; '' when unreadable. */
export function timeText(time) {
  const m = /^(\d{2}):(\d{2})$/.exec(String(time ?? ''));
  return m ? `${Number(m[1]) % 12 || 12}:${m[2]} ${Number(m[1]) < 12 ? 'am' : 'pm'}` : '';
}
