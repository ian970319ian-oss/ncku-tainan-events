"""文化部「藝文活動-所有類別」開放資料，只保留台南市。

cloud.culture.tw 的 robots.txt 為 Disallow: /，但 https://data.gov.tw/dataset/6478
以「政府資料開放授權條款-第1版」公布下面這個網址供下載。專案擁有者決定：
每天最多請求這個網址一次（不重試），不抓該主機的其他頁面。
"""
import re
from collections import Counter

from . import clean

URL = "https://cloud.culture.tw/frontsite/trans/SearchShowAction.do?method=doFindTypeJ&category=all"

CATEGORIES = {
    "1": "音樂", "2": "戲劇", "3": "舞蹈", "4": "親子", "5": "獨立音樂",
    "6": "展覽", "7": "講座", "8": "電影", "11": "綜藝", "13": "競賽",
    "14": "徵選", "15": "其他", "17": "演唱會", "19": "研習課程", "200": "閱讀",
}
TAINAN = re.compile(r"^\s*\d{0,6}\s*[臺台]南市")


def fetch(client):
    return client.get_ok("GET", URL, attempts=1).json()


def parse(raw, now):
    events, used = [], Counter()
    for item in raw:
        for show in item.get("showInfo") or []:
            if not in_tainan(show):
                continue
            event = parse_show(item, show, now)
            if event is None:
                print(f"  警告：略過時間或名稱不明的場次：{item.get('UID')}")
                continue
            used[event["id"]] += 1
            if used[event["id"]] > 1:  # 同時間、不同場地
                event["id"] += f"-{used[event['id']]}"
            events.append(event)
    if not events:
        raise ValueError("文化部資料中沒有台南活動，可能是格式改變")
    return events


def in_tainan(show):
    return bool(TAINAN.match(show.get("location") or show.get("locationName") or ""))


def parse_show(item, show, now):
    title, start = clean.one_line(item.get("title")), clean.parse_dt(show.get("time"))
    if not title or not start:
        return None
    is_free, price_note = fee(show)
    code = str(item.get("category"))
    return clean.make_event(
        id=f"moc-{item['UID']}-{start:%Y%m%d%H%M}",
        title=title,
        source="moc",
        category=CATEGORIES.get(code, "其他"),
        start_time=clean.iso(start),
        end_time=clean.iso(clean.valid_end(start, clean.parse_dt(show.get("endTime")))),
        location=clean.one_line(show.get("locationName")),
        address=clean.one_line(show.get("location")),
        is_free=is_free,
        price_note=price_note,
        register_url=clean.safe_url(item.get("webSales")) or clean.safe_url(item.get("sourceWebPromote")),
        description=clean.summarize(clean.html_to_text(item.get("descriptionFilterHtml"))),
        updated_at=clean.iso(now),
    )


def fee(show):
    """只相信票價欄位；onSales=N（非售票）不等於免費。"""
    price = clean.one_line(show.get("price"))
    if price:
        free = bool(re.search(r"(?<![非不])免費", price)) or re.fullmatch(r"0\s*元?", price) is not None
        paid = re.search(r"[1-9]\d*", price) is not None
        return (None if free == paid else free), price
    if show.get("onSales") == "Y":
        return None, "售票活動，票價請見售票頁面"
    return None, None
