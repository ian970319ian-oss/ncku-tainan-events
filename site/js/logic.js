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
export const isOpen = (e, now) => !isClosed(e, now) && !isFull(e);

// 同來源同名視為同一個活動，不同場次共用「想去」
export const keyOf = e => `${e.source} ${e.title}`;

// 來源只說要買票、沒說票價
export const isTicketed = e => e.is_free == null && /售票/.test(e.price_note ?? "");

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

// 各單位的分類名稱太細，歸成好懂的幾類；順序有意義，「影展」要先於「展覽」判斷
const TYPES = [
  ["電影", /電影|影展|放映/],
  ["表演", /音樂|戲劇|舞蹈|演唱|綜藝|藝術中心/],
  ["講座課程", /演講|講座|課程|研習|教學|工作坊|研討會/],
  ["展覽", /展覽|書展|特展|畫展|聯展|個展/],
  ["節慶", /節慶|藝文活動|年度活動|遊憩|社區/],
  ["親子", /親子/],
];

// 先看來源的分類，分不出來（例如「圖書館活動」）才看名稱
export function typeOf(e) {
  const find = text => TYPES.find(([, pattern]) => pattern.test(text ?? ""))?.[0];
  return find(e.category) ?? find(e.title) ?? (e.source === "ncku" ? "校園生活" : "其他");
}

// 全形半形、大小寫、臺與台視為相同
const normalize = text => text.normalize("NFKC").toLowerCase().replaceAll("臺", "台");

// 空白隔開的每個詞都要出現，但可以在不同欄位
export function matches(e, query) {
  const text = normalize([e.title, e.category, e.location, e.address, e.description].filter(Boolean).join("\n"));
  return normalize(query).split(/\s+/).every(word => text.includes(word));
}

// 不能報名的不顯示，除非使用者已加入想去（可能早就報好名了）
export function applyFilters(events, { place = "all", freeOnly = false, types = [], query = "" }, now, saved = new Set()) {
  return events.filter(e =>
    !hasEnded(e, now) &&
    (isOpen(e, now) || saved.has(keyOf(e))) &&
    (!freeOnly || e.is_free === true) &&
    (!types.length || types.includes(typeOf(e))) &&
    matches(e, query) &&
    (place === "all" || isOnCampus(e) === (place === "on")));
}

const byTime = key => (a, b) => Date.parse(a[key]) - Date.parse(b[key]);

// 截止日不明的排最後，彼此再依開始時間排
export const byDeadline = (a, b) =>
  (Date.parse(a.register_deadline) || Infinity) - (Date.parse(b.register_deadline) || Infinity) || byTime("start_time")(a, b);

export function eventsOn(events, day) {
  const matches = events.filter(e => occursOn(e, day));
  return {
    sessions: mergeSessions(matches.filter(e => !isLongTerm(e))).sort(byDeadline),
    longTerm: matches.filter(isLongTerm).sort(byDeadline),
  };
}

// 剩幾天截止（0 是今天）。00:00 截止等於前一天結束，所以先退 1 毫秒再取日期
export const daysLeft = (e, now) =>
  Math.round((Date.parse(taipeiDay(new Date(Date.parse(e.register_deadline) - 1))) - Date.parse(taipeiDay(now))) / DAY);

export function groupByDeadline(events, now, soonDays = 14) {
  const known = events.filter(e => e.register_deadline).sort(byDeadline);
  const unknown = mergeSessions(events.filter(e => !e.register_deadline));
  return {
    soon: known.filter(e => daysLeft(e, now) <= soonDays),
    later: known.filter(e => daysLeft(e, now) > soonDays),
    dated: unknown.filter(e => !isLongTerm(e)),
    longTerm: unknown.filter(isLongTerm).sort(byTime("end_time")),
  };
}

// 同一活動只留最近一場，並在 sessions 記下所有場次時間，避免逐日開課的活動洗版
export function mergeSessions(events) {
  const merged = new Map();
  for (const e of [...events].sort(byTime("start_time"))) {
    const key = keyOf(e);
    if (merged.has(key)) merged.get(key).sessions.push(e.start_time);
    else merged.set(key, { ...e, sessions: [e.start_time] });
  }
  return [...merged.values()];
}

export function sessionsByDay(events) {
  const byDay = new Map();
  for (const e of events) {
    if (isLongTerm(e)) continue;
    // 與 occursOn 同一套判斷，月曆數字才會和首頁一致
    for (let day = dayOf(e.start_time); occursOn(e, day); day = addDays(day, 1)) {
      const list = byDay.get(day) ?? [];
      if (!list.some(other => keyOf(other) === keyOf(e))) byDay.set(day, [...list, e]);
    }
  }
  return byDay;
}

export function nearestDays(events, day, today, n = 3) {
  const distance = d => Math.abs(Date.parse(d) - Date.parse(day));
  return [...sessionsByDay(events).keys()]
    .filter(d => d >= today && d !== day)
    .sort((a, b) => distance(a) - distance(b) || a.localeCompare(b))
    .slice(0, n)
    .sort();
}

export function calendarUrl(e) {
  const compact = time => time.slice(0, 19).replace(/[-:]/g, "");
  const end = e.end_time ?? e.start_time;
  // 整天的活動只給日期，Google 的結束日不含當天，所以加一天
  const dates = dateOnly(e.start_time)
    ? `${compact(dayOf(e.start_time))}/${compact(addDays(dayOf(end), 1))}`
    : `${compact(e.start_time)}/${compact(end)}`;
  return "https://calendar.google.com/calendar/render?" + new URLSearchParams({
    action: "TEMPLATE", text: e.title, dates, ctz: "Asia/Taipei",
    location: e.address ?? e.location ?? "", details: e.register_url ?? "",
  });
}
