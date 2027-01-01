import { addDays, daysLeft, isLongTerm, taipeiDay } from "./logic.js";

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
    document.querySelector("main").replaceChildren(
      el("p", { role: "alert" }, "活動資料載入失敗，請稍後重新整理頁面。"));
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

// 左側日期方塊：一般活動顯示舉辦日，長期活動顯示最後一天
function dateTile(e, longTerm) {
  const iso = longTerm ? e.end_time : e.start_time;
  const [, m, d] = iso.slice(0, 10).split("-").map(Number);
  const weekday = "日一二三四五六"[new Date(`${iso.slice(0, 10)}T00:00:00Z`).getUTCDay()];
  return el("time", { className: "tile", dateTime: iso },
    el("span", {}, longTerm ? "活動至" : `${m} 月`),
    el("b", {}, longTerm ? `${m}/${d}` : String(d)),
    el("span", {}, `週${weekday}`));
}

function deadlineInfo(e, now) {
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

export function card(e, now) {
  const longTerm = isLongTerm(e);
  const fee = e.is_free === true ? "免費" : e.is_free === false ? "需付費" : "費用請確認";
  // 觀光署給的是活動介紹頁，不是報名頁
  const linkText = e.source === "tad" ? "活動網頁" : "前往報名";
  const when = longTerm ? `${formatDay(e.start_time.slice(0, 10))}起` : timeText(e);

  return el("article", {},
    dateTile(e, longTerm),
    el("div", { className: "info" },
      el("p", { className: "muted" }, [SOURCES[e.source], e.category].filter(Boolean).join("・")),
      el("h4", {}, e.title),
      el("p", {}, [when, e.location].filter(Boolean).join("｜")),
      el("ul", { className: "facts" },
        el("li", { className: e.is_free ? "chip-label free" : "chip-label" }, fee),
        e.remaining_slots != null && el("li", {}, `剩 ${e.remaining_slots} 個名額`),
        e.eligibility && el("li", {}, e.eligibility),
        e.sessionCount > 1 && el("li", {}, `共 ${e.sessionCount} 場，這是最近一場`)),
      (e.description || e.address || e.price_note) && el("details", {},
        el("summary", {}, "詳細資訊"),
        e.price_note && el("p", {}, `費用說明：${e.price_note}`),
        e.address && el("p", {}, `地址：${e.address}`),
        e.description && el("p", {}, e.description))),
    el("div", { className: "action" },
      deadlineInfo(e, now),
      isWebUrl(e.register_url) && el("a", {
        className: e.register_deadline ? "button primary" : "button",
        href: e.register_url, target: "_blank", rel: "noopener noreferrer",
        ariaLabel: `${linkText}：${e.title}（另開分頁）`,
      }, linkText)),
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
