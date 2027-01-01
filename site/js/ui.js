import { addDays, calendarUrl, daysLeft, isClosed, isFull, isLongTerm, isTicketed, keyOf, taipeiDay } from "./logic.js";
import { savedKeys, toggleSaved } from "./saved.js";

const SOURCES = { ncku: "成大", moc: "文化部", tad: "觀光署" };

// 來源內容一律經由這裡放進畫面：字串子節點會變成文字節點，不會被當成 HTML
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
}

// 分頁開著跨過午夜，「今天」與資料都過期了，回到分頁時重新載入
const openedOn = taipeiDay(new Date());
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && taipeiDay(new Date()) !== openedOn) location.reload();
});

export async function loadData() {
  try {
    // 每次都向伺服器確認有沒有新版，否則瀏覽器可能沿用昨天的資料
    const res = await fetch("data/events.json", { cache: "no-cache" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    showFooter(data);
    return data;
  } catch (err) {
    const main = document.querySelector("main");
    main.classList.remove("layout");
    main.replaceChildren(el("div", { className: "empty", role: "alert" },
      el("p", {}, "活動資料載入失敗，可能是網路不穩。"),
      el("button", { type: "button", onclick: () => location.reload() }, "再試一次")));
    throw err;
  }
}

// 直接切字串與用 UTC 算星期，避免受使用者裝置時區影響
export function formatDay(day) {
  const [y, m, d] = day.split("-").map(Number);
  const weekday = "日一二三四五六"[new Date(`${day}T00:00:00Z`).getUTCDay()];
  // 離現在不到 11 個月就不會看錯年份，省略比較好讀
  const near = Math.abs(Date.parse(day) - Date.now()) < 330 * 864e5;
  const year = near ? "" : `${y}/`;
  return `${year}${m}/${d}（${weekday}）`;
}

const formatDateTime = (iso) => `${formatDay(iso.slice(0, 10))}${iso.slice(11, 16)}`;

// 「1/5 00:00 截止」容易誤以為 1/5 整天可報名，改寫成同一時刻的「1/4 24:00」
const formatDeadline = (iso) => iso.slice(11, 16) === "00:00"
  ? `${formatDay(addDays(iso.slice(0, 10), -1))}24:00` : formatDateTime(iso);

function timeText({ start_time: start, end_time: end }) {
  // T00:00 代表來源只給了日期
  const from = start.slice(11, 16);
  const to = end?.slice(11, 16);
  const hasTo = to && to !== "00:00";
  if (from === "00:00") return hasTo ? `至 ${to}` : "時間請見活動頁";
  if (!hasTo) return from;
  return end.slice(0, 10) === start.slice(0, 10) ? `${from}–${to}` : `${from} – ${formatDateTime(end)}`;
}

// 左側日期方塊：顯示開始日，已經開始的長期活動改顯示最後一天
function dateTile(e, ongoing) {
  const iso = ongoing ? e.end_time : e.start_time;
  const [, m, d] = iso.slice(0, 10).split("-").map(Number);
  const weekday = "日一二三四五六"[new Date(`${iso.slice(0, 10)}T00:00:00Z`).getUTCDay()];
  return el("time", { className: "tile", dateTime: iso },
    el("span", {}, ongoing ? "活動至" : `${m} 月`),
    el("b", {}, ongoing ? `${m}/${d}` : String(d)),
    el("span", {}, `週${weekday}`));
}

function deadlineInfo(e, now) {
  if (isFull(e)) return el("p", { className: "deadline" }, "已額滿");
  if (isClosed(e, now)) return el("p", { className: "deadline" }, "報名已截止");
  if (!e.register_deadline) return el("p", { className: "deadline" }, "截止日請確認");
  const left = daysLeft(e, now);
  const text = left === 0 ? "今天截止" : left === 1 ? "明天截止" : `剩 ${left} 天`;
  const level = left <= 3 ? "urgent" : left <= 14 ? "soon" : "";
  return el("p", { className: "deadline" },
    el("strong", { className: `chip-label ${level}` }, text),
    el("span", {}, `${formatDeadline(e.register_deadline)} 截止`));
}

function isWebUrl(url) {
  try {
    return ["http:", "https:"].includes(new URL(url).protocol);
  } catch {
    return false;
  }
}

function sessionsText({ sessions = [] }) {
  if (sessions.length < 2) return null;
  const sameDay = sessions.every((s) => s.slice(0, 10) === sessions[0].slice(0, 10));
  return sameDay
    ? `當天 ${sessions.length} 場：${sessions.map((s) => s.slice(11, 16)).join("、")}`
    : `共 ${sessions.length} 場，這是最近一場`;
}

function saveButton(e) {
  const key = keyOf(e);
  const button = el("button", { type: "button", className: "save", title: "想去", onclick: () => {
    toggleSaved(key);
    // 同一活動可能同時出現在週六與週日
    for (const other of document.querySelectorAll(".save")) other.sync();
    document.dispatchEvent(new Event("savedchange"));
  } });
  button.sync = () => {
    const saved = savedKeys.has(key);
    button.ariaPressed = saved;
    button.ariaLabel = `想去：${e.title}`;
    button.textContent = saved ? "★" : "☆";
  };
  button.sync();
  return button;
}

// 來源沒給網址時，讓使用者至少能一鍵搜尋
function mainLink(e, now) {
  const found = isWebUrl(e.register_url);
  const canRegister = e.register_deadline && !isClosed(e, now) && !isFull(e);
  const text = !found ? "上網搜尋" : isTicketed(e) ? "前往購票" : canRegister ? "前往報名" : "活動網頁";
  return el("a", {
    className: found && canRegister ? "button primary" : "button",
    href: found ? e.register_url : `https://www.google.com/search?${new URLSearchParams({ q: e.title })}`,
    target: "_blank", rel: "noopener noreferrer",
    ariaLabel: `${text}：${e.title}（另開分頁）`,
  }, text);
}

// hideUnknown：該區標題已說明沒有截止日，就不必每張卡片再講一次
export function card(e, now, { hideUnknown = false } = {}) {
  const longTerm = isLongTerm(e);
  const ongoing = longTerm && e.start_time.slice(0, 10) <= taipeiDay(now);
  const fee = e.is_free === true ? "免費" : e.is_free === false ? "需付費" : isTicketed(e) ? "售票" : "費用請確認";
  const when = longTerm
    ? `${formatDay(e.start_time.slice(0, 10))}– ${formatDay(e.end_time.slice(0, 10))}` : timeText(e);

  return el("article", {},
    dateTile(e, ongoing),
    el("div", { className: "info" },
      el("p", { className: "muted" }, [SOURCES[e.source], e.category].filter(Boolean).join("・")),
      el("h4", {}, e.title),
      el("p", {}, [when, e.location].filter(Boolean).join("｜")),
      el("ul", { className: "facts" },
        el("li", { className: e.is_free ? "chip-label free" : "chip-label" }, fee),
        e.remaining_slots != null && el("li", {}, `剩 ${e.remaining_slots} 個名額`),
        e.eligibility && el("li", {}, e.eligibility),
        sessionsText(e) && el("li", {}, sessionsText(e))),
      (e.description || e.address || e.price_note || !longTerm) && el("details", {},
        el("summary", {}, longTerm ? "詳細資訊" : "詳細資訊、加入日曆"),
        e.price_note && el("p", {}, `費用說明：${e.price_note}`),
        e.address && el("p", {}, `地址：${e.address}`),
        e.description && el("p", {}, e.description),
        !longTerm && el("p", {}, el("a", { href: calendarUrl(e), target: "_blank", rel: "noopener noreferrer" }, "加到 Google 日曆")))),
    el("div", { className: "action" },
      !(hideUnknown && !e.register_deadline) && deadlineInfo(e, now),
      el("div", { className: "buttons" }, saveButton(e), mainLink(e, now))),
  );
}

function showFooter({ generated_at, sources }) {
  const stale = Object.entries(sources)
    .filter(([, s]) => !s.ok)
    .map(([key, s]) => el("p", {},
      `${SOURCES[key]}活動資料最近一次更新失敗，` +
      (s.fetched_at ? `目前顯示的是 ${formatDateTime(s.fetched_at)} 的資料。` : "目前沒有資料。")));

  document.querySelector("footer").replaceChildren(
    el("p", {}, `資料更新時間：${formatDateTime(generated_at)}`),
    ...stale,
    el("p", {}, "資料來源：成大全校活動資訊系統；文化部",
      el("a", { href: "https://data.gov.tw/dataset/6478" }, "藝文活動"), "；交通部觀光署",
      el("a", { href: "https://data.gov.tw/dataset/7778" }, "觀光活動"),
      "。後兩者依政府資料開放授權條款－第1版使用。"),
    el("p", {}, "資訊以原報名頁為準。"),
  );
}
