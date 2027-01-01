import {
  addDays, applyFilters, byDeadline, eventsOn, groupByDeadline, isOpen, keyOf,
  mergeSessions, nearestDays, sessionsByDay, taipeiDay, typeOf, weekendOf,
} from "./logic.js";
import { el, loadData, card, formatDay } from "./ui.js";
import { savedKeys } from "./saved.js";

const $ = (id) => document.getElementById(id);
const today = taipeiDay(new Date());

// addDays(x, 0) === x 擋掉 2027-02-31；Date.parse 擋掉 2027-99-99
const isValidDay = (s) =>
  /^\d{4}-\d{2}-\d{2}$/.test(s) && s >= today && !Number.isNaN(Date.parse(s)) && addDays(s, 0) === s;

// view 是 "open"（可報名）、"weekend"（這週末）、"saved"（想去）或某一天 "YYYY-MM-DD"
const params = new URLSearchParams(location.search);
const param = params.get("date") ?? "";
let view = ["weekend", "saved"].includes(param) || isValidDay(param) ? param : "open";
let events = [];

const isSaved = (e) => savedKeys.has(keyOf(e));
const typeBoxes = () => [...document.querySelectorAll("[name=type]")];
const placeBox = (value) => document.querySelector(`[name=place][value="${value}"]`);

const readFilters = () => ({
  query: $("query").value.trim(),
  types: typeBoxes().filter((box) => box.checked).map((box) => box.value),
  place: document.querySelector("[name=place]:checked").value,
  freeOnly: $("free").checked,
});

// 已套用的條件：[顯示文字, 移除的方法]
const applied = ({ query, types, place, freeOnly }) => [
  query && [`「${query}」`, () => { $("query").value = ""; }],
  ...types.map((type) => [type, () => { typeBoxes().find((box) => box.value === type).checked = false; }]),
  place !== "all" && [place === "on" ? "校內" : "校外", () => { placeBox("all").checked = true; }],
  freeOnly && ["免費", () => { $("free").checked = false; }],
].filter(Boolean);

// ---------- 畫面 ----------

function render() {
  const now = new Date();
  const filters = readFilters();
  const active = applied(filters);
  const list = applyFilters(events, filters, now, savedKeys);

  for (const name of ["open", "weekend", "saved"]) $(name).ariaPressed = view === name;
  showSavedCount();
  showStrip(list);
  showDate();
  const inPanel = active.length - (filters.query ? 1 : 0);
  $("toggle").textContent = inPanel ? `篩選（${inPanel}）` : "篩選";
  $("applied").replaceChildren(...active.map(([label, clear]) => clearButton(`${label} ✕`, `移除篩選：${label}`, [clear])),
    ...(active.length > 1 ? [clearButton("全部清除", "清除全部篩選", active.map(([, clear]) => clear))] : []));

  const show = { open: openView, saved: savedView }[view] ?? dayView;
  $("results").replaceChildren(...show(list, now, active).filter(Boolean));
  if (filters.freeOnly) $("status").textContent += "。費用不明的沒有列入";
}

// 按鈕會隨重繪消失，把焦點移到標題，鍵盤使用者才不用從頭 Tab
function clearButton(text, ariaLabel, clears) {
  return el("button", { type: "button", ariaLabel, onclick: () => {
    clears.forEach((clear) => clear());
    update();
    $("title").focus();
  } }, text);
}

const clearAllButton = (active) => active.length > 0 &&
  clearButton("清除篩選", "清除全部篩選", active.map(([, clear]) => clear));

function openView(all, now, active) {
  const { soon, later, dated, longTerm } = groupByDeadline(all.filter((e) => isOpen(e, now)), now);
  const count = soon.length + later.length + dated.length + longTerm.length;
  $("title").textContent = "可報名的活動";
  $("status").textContent = `共 ${count} 個，快截止的排前面`;
  if (!count) return [el("div", { className: "empty" }, el("p", {}, "沒有符合條件的活動。"), clearAllButton(active))];
  return [
    section("14 天內截止", soon, now),
    section("之後截止", later, now),
    section("沒有截止日資料的場次", dated, now, { note: "依活動日期排序，報名或購票期限請看原網頁。", hideUnknown: true }),
    section("沒有截止日資料的展覽與長期活動", longTerm, now, { note: "快結束的排前面。", hideUnknown: true }),
  ];
}

function savedView(all, now, active) {
  const mine = mergeSessions(all.filter(isSaved));
  const open = mine.filter((e) => isOpen(e, now)).sort(byDeadline);
  const closed = mine.filter((e) => !isOpen(e, now));
  $("title").textContent = "想去的活動";
  $("status").textContent = `共 ${mine.length} 個，只存在這個瀏覽器`;
  if (!mine.length) {
    return [el("div", { className: "empty" },
      el("p", {}, active.length ? "想去的活動裡，沒有符合條件的。" : "還沒有想去的活動。按活動旁的 ☆，就會收在這裡。"),
      clearAllButton(active))];
  }
  return [
    section("還可以報名", open, now),
    section("已截止或額滿", closed, now, { note: "如果已經報名，別忘了參加。" }),
  ];
}

function dayView(list, now, active) {
  const days = view === "weekend" ? weekendOf(today) : [view];
  const results = days.map((day) => ({ day, ...eventsOn(list, day) }));
  const count = results.reduce((n, r) => n + r.sessions.length, 0);
  // 長期活動在週末兩天都會出現，同一個只列一次
  const longTerm = [...new Map(results.flatMap((r) => r.longTerm).map((e) => [e.id, e])).values()];

  $("title").textContent = days.map(dayName).join("、");
  $("status").textContent = `${count} 個當天活動、${longTerm.length} 個長期活動，快截止的排前面`;
  return [
    ...(count
      ? results.map((r) => section(days.length > 1 ? dayName(r.day) : "當天活動", r.sessions, now))
      : [emptyHint(list, days[0], active)]),
    section("進行中的展覽與長期活動", longTerm, now),
  ];
}

const dayName = (day) =>
  ({ [today]: "今天 ", [addDays(today, 1)]: "明天 " }[day] ?? "") + formatDay(day);

function section(title, list, now, { note, hideUnknown } = {}) {
  return list.length > 0 && el("section", {},
    el("h3", {}, title, el("span", { className: "count" }, String(list.length))),
    note && el("p", { className: "muted" }, note),
    el("div", { className: "list" }, ...list.map((e) => card(e, now, { hideUnknown }))));
}

function emptyHint(list, day, active) {
  const near = nearestDays(list, day, today);
  return el("div", { className: "empty" },
    el("p", {}, active.length ? "沒有符合條件的當天活動。" : "這天沒有單場活動。"),
    near.length > 0 && el("p", {}, "最近有活動的日期："),
    ...near.map((d) => el("button", { type: "button", onclick: () => { select(d); $("title").focus(); } }, formatDay(d))),
    clearAllButton(active));
}

const showSavedCount = () => {
  const count = new Set(applyFilters(events, {}, new Date(), savedKeys).filter(isSaved).map(keyOf)).size;
  $("saved").textContent = count ? `★ 想去 ${count}` : "☆ 想去";
};

// 不是看某一天時留空，這樣再選同一天也會觸發 change
const showDate = () => {
  const inStrip = isValidDay(view) && view <= addDays(today, 13);
  $("date").value = isValidDay(view) ? view : "";
  $("date").classList.toggle("active", isValidDay(view) && !inStrip);
};

// ---------- 未來兩週 ----------

const strip = Array.from({ length: 14 }, (_, i) => {
  const day = addDays(today, i);
  const weekday = formatDay(day).slice(-2, -1);
  const count = el("span");
  const button = el("button", { type: "button", onclick: () => select(day) },
    el("span", {}, i === 0 ? "今天" : `週${weekday}`), el("b", {}, String(Number(day.slice(8)))), count);
  button.classList.toggle("weekend", "六日".includes(weekday));
  return { day, button, count };
});

// 只更新數字、不重建按鈕，焦點和捲動位置才不會跑掉
function showStrip(list) {
  const byDay = sessionsByDay(list);
  for (const { day, button, count } of strip) {
    const n = byDay.get(day)?.length ?? 0;
    count.textContent = n ? `${n} 個` : "–";
    button.classList.toggle("none", n === 0);
    button.ariaPressed = view === day;
    button.ariaLabel = `${formatDay(day)}，${n} 個活動`;
  }
}

// ---------- 操作 ----------

// 條件寫進網址，重新整理或傳給朋友都會看到同樣的結果
function update() {
  const { query, types, place, freeOnly } = readFilters();
  const next = new URLSearchParams();
  if (view !== "open") next.set("date", view);
  if (query) next.set("q", query);
  if (types.length) next.set("type", types.join(","));
  if (place !== "all") next.set("place", place);
  if (freeOnly) next.set("free", "1");
  history.replaceState(null, "", String(next) ? `?${next}` : location.pathname);
  render();
}

function select(newView) {
  view = newView;
  update();
}

({ events } = await loadData());

const order = ["講座課程", "表演", "電影", "展覽", "節慶", "親子", "校園生活", "其他"];
const present = new Set(events.map(typeOf));
$("types").append(...order.filter((type) => present.has(type)).map((type) =>
  el("label", { className: "choice" }, el("input", { type: "checkbox", name: "type", value: type }), el("span", {}, type))));
$("strip").append(...strip.map((s) => s.button));

$("query").value = params.get("q") ?? "";
$("free").checked = params.get("free") === "1";
if (["on", "off"].includes(params.get("place"))) placeBox(params.get("place")).checked = true;
const wanted = (params.get("type") ?? "").split(",");
for (const box of typeBoxes()) box.checked = wanted.includes(box.value);

$("date").min = today;
for (const name of ["open", "weekend", "saved"]) $(name).onclick = () => select(name);
$("date").onchange = (event) => {
  event.stopPropagation();
  const value = $("date").value;
  if (isValidDay(value)) select(value); // 鍵盤輸入到一半的值先不理會
};
$("date").onblur = showDate;
$("toggle").onclick = () => { $("toggle").ariaExpanded = $("toggle").ariaExpanded !== "true"; };
$("filters").onchange = update;
// 打字時立即篩選，打完才寫進網址。注音還在選字時先不搜尋，否則會拿「ㄧㄣ」去找而閃出沒有結果
$("query").oninput = (event) => { if (!event.isComposing) render(); };
$("query").addEventListener("compositionend", render);
$("query").onchange = update;
document.addEventListener("savedchange", showSavedCount);
render();
