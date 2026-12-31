const HOUR = 3600000;
const DAY = 24 * HOUR;

// 台灣固定 UTC+8、沒有日光節約，直接平移後取 UTC 日期，就不受裝置時區影響
export const taipeiDay = date => new Date(date.getTime() + 8 * HOUR).toISOString().slice(0, 10);

// "YYYY-MM-DD" 會被當成 UTC 午夜解析，全程用 UTC 運算才不會差一天
export const addDays = (day, n) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);

export function weekendOf(today) {
  const weekday = new Date(today).getUTCDay();
  if (weekday === 0) return [today];
  const saturday = addDays(today, 6 - weekday);
  return [saturday, addDays(saturday, 1)];
}

const dayOf = time => time.slice(0, 10);
// 來源常以午夜表示「只有日期」
const dateOnly = time => time.slice(11, 19) === "00:00:00";

export const isClosed = (e, now) => e.register_deadline != null && now >= new Date(e.register_deadline);
export const isFull = e => e.remaining_slots === 0;

export function hasEnded(e, now) {
  if (e.end_time == null || dateOnly(e.end_time)) return taipeiDay(now) > dayOf(e.end_time ?? e.start_time);
  return now >= new Date(e.end_time);
}

export const isLongTerm = e => e.end_time != null && Date.parse(e.end_time) - Date.parse(e.start_time) > DAY;

export function occursOn(e, day) {
  const start = dayOf(e.start_time);
  // 有明確開始時刻的短活動只算開始日，跨午夜的演出才不會出現兩次
  const spans = isLongTerm(e) || dateOnly(e.start_time);
  const end = spans && e.end_time ? dayOf(e.end_time) : start;
  return start <= day && day <= end;
}

export const isOnCampus = e => e.source === "ncku" || /成功大學|成大/.test(`${e.location ?? ""} ${e.address ?? ""}`);

export function applyFilters(events, { place = "all", freeOnly = false, category = "", showUnavailable = false }, now) {
  return events.filter(e =>
    !hasEnded(e, now) &&
    (showUnavailable || !(isClosed(e, now) || isFull(e))) &&
    (!freeOnly || e.is_free === true) &&
    (!category || e.category === category) &&
    (place === "all" || isOnCampus(e) === (place === "on")));
}

const byTime = key => (a, b) => Date.parse(a[key]) - Date.parse(b[key]);

export function eventsOn(events, day) {
  const matches = events.filter(e => occursOn(e, day));
  return {
    sessions: matches.filter(e => !isLongTerm(e)).sort(byTime("start_time")),
    longTerm: matches.filter(isLongTerm).sort(byTime("end_time")),
  };
}

export function closingSoon(events, now, days = 14) {
  const limit = now.getTime() + days * DAY;
  return events
    .filter(e => e.register_deadline != null && !isClosed(e, now) && !isFull(e) && Date.parse(e.register_deadline) <= limit)
    .sort(byTime("register_deadline"));
}

export function countByDay(events) {
  const counts = new Map();
  for (const e of events) {
    if (isLongTerm(e)) continue;
    // 與 occursOn 同一套判斷，月曆數字才會和首頁一致
    for (let day = dayOf(e.start_time); occursOn(e, day); day = addDays(day, 1)) {
      counts.set(day, (counts.get(day) ?? 0) + 1);
    }
  }
  return counts;
}

export function nearestDays(events, day, today, n = 3) {
  const distance = d => Math.abs(Date.parse(d) - Date.parse(day));
  return [...countByDay(events).keys()]
    .filter(d => d >= today && d !== day)
    .sort((a, b) => distance(a) - distance(b) || a.localeCompare(b))
    .slice(0, n)
    .sort();
}
