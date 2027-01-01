"""交通部觀光署「活動 - 觀光資訊資料庫」開放資料，只保留台南市。

來源頁：https://data.gov.tw/dataset/7778（政府資料開放授權條款-第1版，每日更新）
欄位與代碼依「觀光資料標準 V2.1」。
"""
import io
import json
import zipfile
from datetime import datetime

from . import clean
from .fetch import ensure_allowed

URL = "https://media.taiwan.net.tw/XMLReleaseAll_public/v2.0/Zh_tw/Event-json.zip"

CATEGORIES = {
    1: "節慶活動", **{code: "節慶活動" for code in range(101, 111)},
    2: "藝文活動", 3: "年度活動", 4: "遊憩活動", 5: "地方社區活動", 9: "其他",
    # 201 以後對應文化部的類別，名稱與 moc.py 一致
    201: "音樂", 202: "戲劇", 203: "舞蹈", 204: "親子", 205: "獨立音樂",
    206: "展覽", 207: "講座", 208: "電影", 209: "綜藝", 210: "競賽",
    211: "徵選", 212: "演唱會", 213: "研習課程", 214: "閱讀", 215: "其他",
}
NOT_HELD = ("EventCancelled", "EventPostponed")  # 延期代表原日期已無效


def fetch(client):
    ensure_allowed(client, URL)
    archive = zipfile.ZipFile(io.BytesIO(client.get_ok("GET", URL).content))
    return json.loads(archive.read("EventList.json").decode("utf-8-sig"))["Events"]


def parse(raw, now):
    items = [item for item in raw if isinstance(item, dict) and in_tainan(item) and item.get("EventStatus") not in NOT_HELD]
    events = clean.parse_each(items, lambda item: parse_event(item, now), "觀光署")
    if not events:
        raise ValueError("觀光署資料中沒有台南活動，可能是格式改變")
    return events


def in_tainan(item):
    address = item.get("PostalAddress")
    return isinstance(address, dict) and address.get("City") in ("臺南市", "台南市")


def parse_event(item, now):
    address = item["PostalAddress"]
    title, start = clean.one_line(item.get("EventName")), parse_time(item.get("StartDateTime"))
    if not title or not start:
        raise ValueError(f"名稱或時間不明（{item.get('EventID')}）")
    town, street = address.get("Town") or "", address.get("StreetAddress") or ""
    # IsAccessibleForFree 全國每一筆都是 0，等於沒有填；簡介常混著子活動的費用，也不能拿來判斷
    fee = item.get("FeeInfo")
    return clean.make_event(
        id=f"tad-{item['EventID'].removeprefix('Event_')}",
        title=title,
        source="tad",
        category=category(item.get("EventClasses") or []),
        start_time=clean.iso(start),
        end_time=clean.iso(clean.valid_end(start, end_time(start, parse_time(item.get("EndDateTime"))))),
        location=street or town,
        address=f"{address['City']}{town}{street}" if street else None,
        is_free=clean.fee_from_text(fee)[0],
        price_note=fee,
        register_url=clean.safe_url(item.get("WebsiteURL")),
        description=clean.summarize(item.get("Description")),
        updated_at=clean.iso(now),
    )


def parse_time(text):
    try:
        return datetime.fromisoformat(text or "").astimezone(clean.TAIPEI)
    except ValueError:
        return None


def end_time(start, end):
    """整天的活動有的寫到 23:59:59，統一成 00:00（本專案用來表示「只有日期」）。"""
    if end and f"{start:%H%M%S}" == "000000" and f"{end:%H%M%S}" == "235959":
        return end.replace(hour=0, minute=0, second=0)
    return end


def category(codes):
    """一筆可能有多個代碼，數字大的較具體（例如 2 藝文活動、212 演唱會）。"""
    return next((CATEGORIES[code] for code in sorted(codes, reverse=True) if code in CATEGORIES), None)
