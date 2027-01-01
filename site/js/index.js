import { taipeiDay, addDays, weekendOf, applyFilters, eventsOn, groupByDeadline, nearestDays } from "./logic.js";
import { el, loadData, card, formatDay } from "./ui.js";

const $ = (id) => document.getElementById(id);
const today = taipeiDay(new Date());

// addDays(x, 0) === x 擋掉 2027-02-31；Date.parse 擋掉 2027-99-99
const isValidDay = (s) =>
  /^\d{4}-\d{2}-\d{2}$/.test(s) && s >= today && !Number.isNaN(Date.parse(s)) && addDays(s, 0) === s;

// view 是 "open"（可報名）、"weekend"（這週末）或某一天 "YYYY-MM-DD"
const param = new URLSearchParams(location.search).get("date") ?? "";
let view = param === "weekend" || isValidDay(param) ? param : "open";
let events = [];

// 不是看某一天時留空，這樣再選同一天也會觸發 change
const showDate = () => { $("date").value = isValidDay(view) ? view : ""; };

function render() {
  const now = new Date();
  const list = applyFilters(events, {
    place: document.querySelector("[name=place]:checked").value,
    freeOnly: $("free").checked,
    category: $("category").value,
    query: $("query").value,
  }, now);

  $("open").ariaPressed = view === "open";
  $("today").ariaPressed = view === today;
  $("weekend").ariaPressed = view === "weekend";
  $("date").classList.toggle("active", isValidDay(view) && view !== today);
  showDate();

  $("results").replaceChildren(...(view === "open" ? openView(list, now) : dayView(list, now)).filter(Boolean));
}

function openView(list, now) {
  const { soon, later, unknown } = groupByDeadline(list, now);
  $("title").textContent = "可報名的活動";
  $("status").textContent = `共 ${soon.length + later.length + unknown.length} 個，依報名截止日排序`;
  if (!list.length) return [el("p", { className: "empty" }, "沒有符合條件的活動，試試換個關鍵字或放寬篩選。")];
  return [
    section("14 天內截止", soon, now),
    section("之後截止", later, now),
    section("來源沒有提供截止日", unknown, now, "依活動時間排序，報名或購票方式請看原網頁。"),
  ];
}

function dayView(list, now) {
  const days = view === "weekend" ? weekendOf(today) : [view];
  const results = days.map((day) => ({ day, ...eventsOn(list, day) }));
  const count = results.reduce((n, r) => n + r.sessions.length, 0);
  // 長期活動在週末兩天都會出現，用 id 去重
  const longTerm = [...new Map(results.flatMap((r) => r.longTerm).map((e) => [e.id, e])).values()];

  $("title").textContent = days.map(formatDay).join("、");
  $("status").textContent = `${count} 個當天場次、${longTerm.length} 個長期活動，依報名截止日排序`;
  return [
    ...(count
      ? results.map((r) => section(days.length > 1 ? formatDay(r.day) : "當天場次", r.sessions, now))
      : [emptyHint(list, days[0])]),
    section("進行中的展覽與長期活動", longTerm, now),
  ];
}

function section(title, list, now, note) {
  return list.length > 0 && el("section", {},
    el("h3", {}, title, el("span", { className: "count" }, String(list.length))),
    note && el("p", { className: "muted" }, note),
    el("div", { className: "list" }, ...list.map((e) => card(e, now))));
}

function emptyHint(list, day) {
  const near = nearestDays(list, day, today);
  return el("div", { className: "empty" },
    el("p", {}, "沒有符合條件的當天場次。"),
    el("p", {}, near.length ? "最近有活動的日期：" : "試試換個關鍵字或放寬篩選。"),
    ...near.map((d) => el("button", { type: "button", onclick: () => pickSuggested(d) }, formatDay(d))));
}

function select(newView) {
  view = newView;
  history.replaceState(null, "", view === "open" ? location.pathname : `?date=${view}`);
  render();
}

// 按鈕會隨重繪消失，把焦點移到標題，鍵盤使用者才不用從頭 Tab
function pickSuggested(day) {
  select(day);
  $("title").focus();
}

({ events } = await loadData());

const categories = [...new Set(events.map((e) => e.category).filter(Boolean))].sort();
$("category").append(...categories.map((c) => el("option", { value: c }, c)));
$("date").min = today;
$("open").onclick = () => select("open");
$("today").onclick = () => select(today);
$("weekend").onclick = () => select("weekend");
$("date").onchange = () => {
  const value = $("date").value;
  if (isValidDay(value)) select(value); // 鍵盤輸入到一半的值先不理會
};
$("date").onblur = showDate;
$("filters").onchange = render;
// 注音還在選字時先不搜尋，否則會拿「ㄧㄣ」去找而閃出沒有結果
$("query").oninput = (event) => { if (!event.isComposing) render(); };
$("query").addEventListener("compositionend", render);
render();
