"""成大全校活動資訊系統。只讀公開列表與詳情頁，不登入。"""
import re

import requests
from bs4 import BeautifulSoup

from . import clean
from .fetch import ensure_allowed

BASE = "https://activity.ncku.edu.tw/index.php"
LIST_FORM = {"cate": "all", "iden": "", "ncku": ""}


def fetch(client, now, previous):
    ensure_allowed(client, BASE)
    # 月曆有完整起訖時間與地點，列表有類別，兩者互補
    calendar = client.get_ok("POST", BASE, params={"c": "apply", "m": "canlendar"}, data=LIST_FORM).json()
    calendar = [item for item in calendar if isinstance(item, dict) and item.get("id")]
    if not calendar:
        raise ValueError("成大月曆沒有任何活動，可能是網站改版")
    old = {event["id"]: event for event in previous}
    try:
        listing = client.get_ok("POST", BASE, params={"c": "apply", "m": "read"}, data=LIST_FORM)
        categories = parse_categories(listing.content.decode("utf-8", "replace"))
    except requests.RequestException as error:  # 列表只用來取類別，不值得為它放棄全部活動
        print(f"  警告：成大列表失敗，類別沿用上次的：{error}")
        categories = {}

    def category(item):
        return categories.get(str(item["id"])) or old.get(f"ncku-{item['id']}", {}).get("category")

    events, failed, streak = [], 0, 0
    for item in calendar:
        try:
            page = client.get_ok("GET", BASE, params={"c": "apply", "m": "ajax_query", "act_id": item["id"]})
            markup = page.content.decode("utf-8", "replace")
            events.append(parse_event(item, markup, category(item), now))
            streak = 0
        except (requests.RequestException, *clean.BAD_RECORD) as error:
            failed += 1
            streak += 1
            print(f"  警告：成大活動 {item['id']} 失敗：{type(error).__name__}: {error}")
            if f"ncku-{item['id']}" in old:
                events.append(old[f"ncku-{item['id']}"])
            if streak == 3:  # 網站可能掛了，別每筆都等到逾時
                raise ValueError("成大詳情頁連續失敗 3 筆")
    if failed * 2 > len(calendar):
        raise ValueError(f"成大詳情頁失敗過多（{failed}/{len(calendar)}）")
    return events


def parse_categories(markup):
    soup = BeautifulSoup(markup, "html.parser")
    result = {}
    for card in soup.select("[id^=act_]"):
        tag = card.select_one(".card-category-tag")
        if tag:
            result[card["id"][len("act_"):]] = clean.one_line(tag.get_text())
    return result


def parse_table(soup):
    """詳情表格轉成 {欄位名: td 元素}。"""
    result = {}
    for th in soup.find_all("th"):
        td = th.find_next_sibling("td")
        if td:
            result[clean.one_line(th.get_text())] = td
    return result


def parse_event(item, markup, category, now):
    soup = BeautifulSoup(markup, "html.parser")
    cells = parse_table(soup)

    def text(name):
        return clean.one_line(cells[name].get_text(" ")) if name in cells else None

    title = text("活動名稱")
    start = clean.parse_dt(item.get("start")) or clean.parse_dt(text("活動開始"))
    if not title or not start:
        raise ValueError("找不到活動名稱或開始時間")
    end = clean.parse_dt(item.get("end")) or clean.parse_dt(text("活動結束"))

    intro = soup.find(id="tabs-2")
    intro_text = clean.html_to_text(str(intro)) if intro else ""
    is_free, price_note = clean.fee_from_text(intro_text)
    page_url = f"{BASE}?c=apply&no={item['id']}"

    return clean.make_event(
        id=f"ncku-{item['id']}",
        title=title,
        source="ncku",
        category=category,
        start_time=clean.iso(start),
        end_time=clean.iso(clean.valid_end(start, end)),
        location=clean.one_line(item.get("active_place")) or text("活動地點"),
        is_free=is_free,
        price_note=price_note,
        register_url=register_url(cells, page_url),
        register_deadline=clean.iso(deadline(text("報名開始"), text("報名結束"))),
        remaining_slots=remaining(text("正取"), item.get("state_info")),
        eligibility=eligibility(text, intro_text),
        description=clean.summarize(intro_text),
        updated_at=clean.iso(now),
    )


def register_url(cells, page_url):
    """沒有站內名額（正取）表示不在站內報名，改用承辦單位提供的連結。"""
    if "正取" not in cells and "相關網站" in cells:
        link = cells["相關網站"].find("a", href=True)
        if link and clean.safe_url(link["href"]):
            return clean.safe_url(link["href"])
    return page_url


def deadline(start_text, end_text):
    """報名期間長度為零或負數時資料無意義，截止日當成不明。"""
    start, end = clean.parse_dt(start_text), clean.parse_dt(end_text)
    if start and end and end <= start:
        return None
    return end


def remaining(quota_text, state_html):
    """「正取 20 / 60」表示已錄取 20、名額 60。"""
    if "已額滿" in (state_html or ""):
        return 0
    match = re.fullmatch(r"(\d+)\s*/\s*(\d+)", quota_text or "")
    if not match or int(match[2]) == 0:
        return None
    return max(0, int(match[2]) - int(match[1]))


AUDIENCE = re.compile(r"(?:參加對象|活動對象|對象及人數|人數限制|對象)[ \t]*(?:[:：][ \t]*\n?|\n)[ \t]*([^\n]{2,60})")


def eligibility(text, intro_text):
    parts = []
    outsiders = text("是否接受校外人員")
    if outsiders == "是":
        parts.append("開放校外人士")
    elif outsiders == "否":
        parts.append("限成大教職員生")
    if text("限定外籍生參加") == "是":
        parts.append("限外籍生")
    dorm = text("住宿生限制")
    if dorm and dorm != "無":
        parts.append(f"住宿生限制：{dorm}")
    limits = text("參加限制")
    groups = ("[編制內教職員]:全部", "[非正式人員]:全部", "[學生]:全部")
    if limits and not all(group in limits for group in groups):
        parts.append(limits)
    if not parts:  # 沒有結構化欄位時，引用簡介中的原文
        match = AUDIENCE.search(intro_text)
        if match:
            return clean.summarize(match[1])
    return "；".join(parts) or None
