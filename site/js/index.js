import { taipeiDay, addDays, weekendOf, applyFilters, eventsOn, closingSoon, nearestDays } from "./logic.js";
import { el, loadData, card, formatDay } from "./ui.js";

const $ = (id) => document.getElementById(id);
const today = taipeiDay(new Date());

// addDays(x, 0) === x 擋掉 2027-02-31；Date.parse 擋掉 2027-99-99
const isValidDay = (s) =>
  /^\d{4}-\d{2}-\d{2}$/.test(s) && s >= today && !Number.isNaN(Date.parse(s)) && addDays(s, 0) === s;

const param = new URLSearchParams(location.search).get("date") ?? "";
let day = isValidDay(param) ? param : today;
let mode = day === today ? "today" : "date";
let events = [];

// 週末模式留空，這樣再選週六也會觸發 change
const showDate = () => { $("date").value = mode === "weekend" ? "" : day; };

function render() {
  const now = new Date();
  const days = mode === "weekend" ? weekendOf(today) : [day];
  $("today").ariaPressed = mode === "today";
  $("weekend").ariaPressed = mode === "weekend";
  $("date").classList.toggle("active", mode === "date");
  showDate();

  const list = applyFilters(events, {
    place: $("place").value,
    freeOnly: $("free").checked,
    category: $("category").value,
    showUnavailable: $("unavailable").checked,
  }, now);
  const results = days.map((d) => ({ day: d, ...eventsOn(list, d) }));
  const count = results.reduce((n, r) => n + r.sessions.length, 0);

  const groups = results.filter((r) => r.sessions.length).map((r) =>
    el("section", {},
      el("h2", {}, `${formatDay(r.day)}的活動（${r.sessions.length}）`),
      ...r.sessions.map((e) => card(e, now))));
  $("sessions").replaceChildren(...(count ? groups : [emptyHint(list, days, now)]));

  // 長期活動在週末兩天都會出現，用 id 去重
  const longTerm = [...new Map(results.flatMap((r) => r.longTerm).map((e) => [e.id, e])).values()]
    .sort((a, b) => (a.end_time ?? "").localeCompare(b.end_time ?? ""));
  showSection($("long"), "進行中的展覽與長期活動", longTerm, now);

  const closing = closingSoon(list, now);
  showSection($("closing"), "快截止（14 天內）", closing, now);
  $("closing-link").hidden = !closing.length;
  $("closing-link").textContent = `14 天內截止報名：${closing.length} 筆 ↓`;

  $("status").textContent =
    `${days.map(formatDay).join("、")}：${count} 個場次、${longTerm.length} 個長期活動`;
}

function showSection(section, title, list, now) {
  section.hidden = !list.length;
  section.replaceChildren(el("h2", {}, `${title}（${list.length}）`), ...list.map((e) => card(e, now)));
}

function emptyHint(list, days, now) {
  const near = nearestDays(list, days[0], today);
  return el("div", { className: "empty" },
    el("p", {}, `${days.map(formatDay).join("、")}沒有符合條件的場次。`),
    near.length
      ? el("p", {}, "最近有活動的日期：")
      : el("p", {}, "目前沒有其他有場次的日期，試試放寬篩選條件。"),
    ...near.map((d) => el("button", { type: "button", onclick: () => pickSuggested(d) }, formatDay(d))));
}

function select(newMode, newDay = today) {
  mode = newMode;
  day = newDay;
  history.replaceState(null, "", mode === "date" ? `?date=${day}` : location.pathname);
  render();
}

// 按鈕會隨重繪消失，把焦點移到摘要，鍵盤使用者才不用從頭 Tab
function pickSuggested(d) {
  select("date", d);
  $("status").focus();
}

({ events } = await loadData());

const categories = [...new Set(events.map((e) => e.category).filter(Boolean))].sort();
$("category").append(...categories.map((c) => el("option", { value: c }, c)));
$("date").min = today;
$("today").onclick = () => select("today");
$("weekend").onclick = () => select("weekend");
$("date").onchange = () => {
  const value = $("date").value;
  if (isValidDay(value)) select("date", value); // 鍵盤輸入到一半的值先不理會
};
$("date").onblur = showDate;
for (const id of ["place", "category", "free", "unavailable"]) $(id).onchange = render;
render();
