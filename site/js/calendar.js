import { taipeiDay, addDays, applyFilters, sessionsByDay } from "./logic.js";
import { el, loadData } from "./ui.js";

const $ = (id) => document.getElementById(id);
const today = taipeiDay(new Date());
const thisMonth = today.slice(0, 7);
let month = thisMonth; // "YYYY-MM"
let sessions = new Map();

// 從該月 1 號往前或往後跳到相鄰月份的任一天，再取年月
const shift = (n) => addDays(`${month}-01`, n > 0 ? 31 : -1).slice(0, 7);

function render() {
  const [y, m] = month.split("-").map(Number);
  $("month").textContent = `${y} 年 ${m} 月`;
  $("prev").disabled = month <= thisMonth;

  const first = `${month}-01`;
  const cells = Array.from({ length: new Date(`${first}T00:00:00Z`).getUTCDay() }, () => el("td"));
  for (let day = first; day.startsWith(month); day = addDays(day, 1)) cells.push(cell(day, m));

  const rows = [];
  while (cells.length) rows.push(el("tr", {}, ...cells.splice(0, 7)));
  $("days").replaceChildren(...rows);
}

function cell(day, m) {
  const d = Number(day.slice(8));
  const list = day >= today ? sessions.get(day) ?? [] : [];
  const number = el("span", {}, String(d));
  const content = list.length
    ? el("a", { href: `index.html?date=${day}`, ariaLabel: `${m}月${d}日，${list.length} 個活動` },
        number, el("b", {}, String(list.length)),
        // 只有寬螢幕放得下名稱，手機由 CSS 隱藏
        el("span", { className: "names" }, ...list.slice(0, 2).map((e) => el("span", {}, e.title))))
    : el("div", {}, number);
  if (day === today) {
    content.classList.add("today");
    content.ariaCurrent = "date";
    content.append(el("small", {}, "今天"));
  }
  return el("td", {}, content);
}

const { events } = await loadData();
sessions = sessionsByDay(applyFilters(events, {}, new Date()));
$("prev").onclick = () => { month = shift(-1); render(); };
$("next").onclick = () => { month = shift(1); render(); };
render();
