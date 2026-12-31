import { addDays, isClosed, isFull, isLongTerm, taipeiDay } from "./logic.js";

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
  const year = day.slice(0, 4) === taipeiDay(new Date()).slice(0, 4) ? "" : `${y}/`;
  return `${year}${m}/${d}（${weekday}）`;
}

const formatDateTime = (iso) => `${formatDay(iso.slice(0, 10))}${iso.slice(11, 16)}`;

// 「1/5 00:00 截止」容易誤以為 1/5 整天可報名，改寫成同一時刻的「1/4 24:00」
const formatDeadline = (iso) => iso.slice(11, 16) === "00:00"
  ? `${formatDay(addDays(iso.slice(0, 10), -1))}24:00` : formatDateTime(iso);

function formatWhen({ start_time: start, end_time: end }, longTerm) {
  const startDay = start.slice(0, 10);
  const endDay = end?.slice(0, 10) ?? startDay;
  const days = endDay === startDay ? formatDay(startDay) : `${formatDay(startDay)}– ${formatDay(endDay)}`;
  if (longTerm) return days;

  // T00:00 代表來源只給了日期
  const from = start.slice(11, 16);
  const to = end?.slice(11, 16);
  const hasTo = to && to !== "00:00";
  if (from === "00:00") return hasTo ? `${days} 至 ${to}` : `${days} 時間請見活動頁`;
  if (!hasTo) return `${formatDay(startDay)}${from}`;
  if (endDay !== startDay) return `${formatDateTime(start)} – ${formatDateTime(end)}`;
  return `${formatDay(startDay)}${from}–${to}`;
}

function isWebUrl(url) {
  try {
    return ["http:", "https:"].includes(new URL(url).protocol);
  } catch {
    return false;
  }
}

export function card(e, now) {
  const fee = e.is_free === true ? "免費" : e.is_free === false ? "需付費" : "費用請確認";
  const rows = [
    ["地點", [e.location, e.address].filter(Boolean).join("｜")],
    ["費用", e.price_note ? `${fee}（${e.price_note}）` : fee],
    ["資格", e.eligibility],
    ["截止", e.register_deadline ? formatDeadline(e.register_deadline) : "截止日請確認"],
    ["剩餘名額", e.remaining_slots?.toString()],
  ].filter(([, value]) => value);

  return el("article", {},
    el("p", { className: "when" }, formatWhen(e, isLongTerm(e))),
    el("h3", {}, e.title),
    isClosed(e, now) && el("strong", { className: "badge" }, "已截止"),
    isFull(e) && el("strong", { className: "badge" }, "已額滿"),
    el("dl", {}, ...rows.map(([name, value]) => el("div", {}, el("dt", {}, name), el("dd", {}, value)))),
    el("p", { className: "muted" },
      [e.source === "ncku" ? "成大活動系統" : "文化部", e.category].filter(Boolean).join("・")),
    e.description && el("details", {}, el("summary", {}, "簡介"), el("p", {}, e.description)),
    isWebUrl(e.register_url) && el("a", {
      className: "button", href: e.register_url, target: "_blank", rel: "noopener noreferrer",
      ariaLabel: `前往報名：${e.title}（另開分頁）`,
    }, "前往報名"),
  );
}

function showFooter({ generated_at, sources }) {
  const names = { ncku: "成大活動資料", moc: "文化部藝文活動資料" };
  const stale = Object.entries(sources)
    .filter(([, s]) => !s.ok)
    .map(([key, s]) => el("p", {},
      `${names[key]}最近一次更新失敗，` +
      (s.fetched_at ? `目前顯示的是 ${formatDateTime(s.fetched_at)} 的資料。` : "目前沒有資料。")));

  document.querySelector("footer").replaceChildren(
    el("p", {}, `資料更新時間：${formatDateTime(generated_at)}`),
    ...stale,
    el("p", {}, "資料來源：成大全校活動資訊系統；文化部藝文活動（政府資料開放授權條款-第1版，",
      el("a", { href: "https://data.gov.tw/dataset/6478" }, "data.gov.tw/dataset/6478"), "）。"),
    el("p", {}, "資訊以原報名頁為準。"),
  );
}
