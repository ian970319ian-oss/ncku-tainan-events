"""與來源無關的清理規則：日期、文字、費用、去重、截止判斷。"""
import html
import re
import unicodedata
from datetime import datetime, timedelta, timezone

from bs4 import BeautifulSoup

TAIPEI = timezone(timedelta(hours=8))  # 台灣沒有日光節約時間，固定 +08:00

FIELDS = (
    "id", "title", "source", "category", "start_time", "end_time", "location",
    "address", "is_free", "price_note", "register_url", "register_deadline",
    "remaining_slots", "eligibility", "description", "updated_at",
)


def make_event(**values):
    """缺少的欄位補 None；打錯欄位名稱會直接報錯。"""
    unknown = set(values) - set(FIELDS)
    if unknown:
        raise ValueError(f"未知欄位：{unknown}")
    for field, value in values.items():
        if isinstance(value, str):  # 來源截斷文字時可能留下半個表情符號，會讓整份資料無法存檔
            values[field] = value.encode("utf-8", "ignore").decode("utf-8")
    for field in ("title", "location", "address", "price_note", "eligibility"):
        values[field] = scrub(values.get(field))
    missing = [field for field in ("id", "title", "source", "start_time") if not values.get(field)]
    if missing:  # 網頁少了這些會整頁壞掉，寧可不收這一筆
        raise ValueError(f"缺少必要欄位：{missing}")
    return {field: values.get(field) for field in FIELDS}


BAD_RECORD = (AttributeError, KeyError, TypeError, ValueError)


def parse_each(records, parse, label):
    """逐筆解析：壞掉的一筆略過，不拖垮整個來源；超過一半壞掉就當成格式改變。"""
    good, bad = [], 0
    for record in records:
        try:
            good.append(parse(record))
        except BAD_RECORD as error:
            bad += 1
            print(f"  警告：略過一筆{label}資料：{type(error).__name__}: {error}")
    if bad * 2 > len(good) + bad:
        raise ValueError(f"{label}資料有 {bad}/{len(good) + bad} 筆無法解析，可能是格式改變")
    return good


# ---------- 日期 ----------

def parse_dt(text):
    """把來源時間轉成台北時區的 datetime；無法辨識就回傳 None，不猜測。"""
    text = (text or "").strip().replace("/", "-").replace("T", " ")
    if re.search(r" 24:00(:00)?$", text):  # 當天 24:00 就是隔天 00:00
        day = parse_dt(text.split()[0])
        return day and day + timedelta(days=1)
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try:
            return datetime.strptime(text, fmt).replace(tzinfo=TAIPEI)
        except ValueError:
            pass
    return None


def iso(dt):
    return dt.isoformat(timespec="seconds") if dt else None


def valid_end(start, end):
    """結束早於開始是錯誤資料，當成不明。"""
    return end if end and end >= start else None


# ---------- 文字 ----------

FULLWIDTH = str.maketrans("０１２３４５６７８９＠．－＋", "0123456789@.-+")
# 長度上限避免超長字串讓比對時間暴增
EMAIL = re.compile(r"[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+")
PHONE = re.compile(
    r"(?<!\d)\(?(?:\+886[-.\s]?\(?0?|0)\d{1,3}\)?[-.\s]?\d{3,4}[-.\s]?\d{3,4}(?!\d)"
    r"(?:\s*(?:#|分機|轉)\s*\d+)?"
)
CONTACT = re.compile(r"承辦人|聯絡人|聯絡窗口|聯絡方式|聯絡資訊|主辦人|分機|洽詢|洽[:：]|轉\s*\d{4,5}")


def one_line(text):
    """解開 HTML 實體並合併空白；空字串回傳 None。"""
    return re.sub(r"\s+", " ", html.unescape("" if text is None else str(text))).strip() or None


def scrub(text):
    """移除電話與信箱（不蒐集個人資料）。"""
    return one_line(PHONE.sub("", EMAIL.sub("", (text or "").translate(FULLWIDTH))))


def html_to_text(markup):
    """HTML 轉純文字，只在區塊元素處換行。"""
    soup = BeautifulSoup(markup or "", "html.parser")
    for tag in soup(["script", "style"]):
        tag.decompose()
    for tag in soup.find_all("br"):
        tag.replace_with("\n")
    for tag in soup.find_all(["p", "div", "li", "tr", "h1", "h2", "h3", "h4"]):
        tag.append("\n")
    lines = (re.sub(r"\s+", " ", line).strip() for line in soup.get_text().splitlines())
    return "\n".join(line for line in lines if line)


def summarize(text, limit=200):
    """產生短簡介：整句刪掉聯絡資訊，再移除其餘電話與信箱。"""
    sentences = re.split(r"(?<=[。！？\n])", (text or "").translate(FULLWIDTH))
    kept = scrub("".join(s for s in sentences if not CONTACT.search(s)))
    if kept and len(kept) > limit:
        kept = kept[:limit].rstrip() + "…"
    return kept


def safe_url(url):
    """只接受 http(s)，擋掉 javascript: 之類的連結。"""
    url = (url or "").strip()
    return url if re.match(r"https?://[^\s/]+", url, re.I) else None


# ---------- 費用 ----------

FREE = re.compile(
    r"(?:費用|票價|報名費|收費)\s*[:：]?\s*(?:免費|免付費|免收費|無料|0\s*元)"
    r"|(?<![非不])免費(?:參加|參與|入場|報名|觀賞|聆聽|索票|走進)"
    r"|(?:活動|入場|參加|報名|全程)(?:皆|均|一律|完全)?(?<![非不])免費"
    r"|不需費用|免報名費"
)
PAID = re.compile(
    r"(?:費用|票價|報名費|收費|售價)\s*[:：]?\s*(?:每人|一般|全票)?\s*"
    r"(?:NT\$?|\$|新[臺台]幣)?\s*[1-9][\d,]*"
)
LIMITED = re.compile(r"會員|學生|兒童|校友|持.{0,6}$|前\s*\d+")


def fee_from_text(text):
    """從簡介找「明確寫出」的費用，回傳 (is_free, price_note)。

    同時出現免費與收費、或只有特定對象免費時，is_free 為 None，保留原文讓人判斷。
    """
    text = text or ""
    free, paid = FREE.search(text), PAID.search(text)
    hit = free or paid
    if not hit:
        return None, None
    begin = text.rfind("\n", 0, hit.start()) + 1
    end = text.find("\n", hit.end())
    line = text[begin:end if end != -1 else len(text)]
    if len(line) > 60:  # 太長就只留關鍵字所在的子句
        at = hit.start() - begin
        clause = max(line.rfind(mark, 0, at) for mark in "，。；！？") + 1
        line = re.split(r"[，。；！？]", line[max(clause, at - 40):])[0][:60]
    note = summarize(line)
    if free and paid:
        return None, note
    if free:
        limited = LIMITED.search(text[max(begin, free.start() - 8):free.start()])
        return (None if limited else True), note
    return False, note


# ---------- 截止判斷 ----------

def is_closed(event, now):
    """截止日不明回傳 False：仍要顯示，由畫面標示「截止日請確認」。"""
    deadline = event["register_deadline"]
    return deadline is not None and now >= datetime.fromisoformat(deadline)


def is_full(event):
    return event["remaining_slots"] == 0


def is_open(event, now):
    return not is_closed(event, now) and not is_full(event)


def is_past(event, now):
    """以「日」比較：來源常用 00:00 表示當天，不能當成那天一開始就結束。"""
    last = event["end_time"] or event["start_time"]
    return datetime.fromisoformat(last).date() < now.date()


# ---------- 去重 ----------

def _norm(text):
    """忽略全半形、大小寫、臺／台、空白與標點的差異。"""
    text = unicodedata.normalize("NFKC", text or "").lower().replace("臺", "台")
    return re.sub(r"[\W_]+", "", text)


def _date_only(event):
    return event["start_time"][11:19] == "00:00:00"


def _same(event, kept):
    if event["source"] == kept["source"]:
        return event["start_time"] == kept["start_time"] and _norm(event["location"]) == _norm(kept["location"])
    # 不同來源的場地寫法常不同，只比名稱與時間；只有日期的那筆，以有時刻的為準
    return event["start_time"] == kept["start_time"] or _date_only(event)


def _rank(event):
    """數字小的優先保留：成大（有報名資訊）> 有時刻的 > 時段較短（較精確的場次）。"""
    start = datetime.fromisoformat(event["start_time"])
    end = event["end_time"]
    length = datetime.fromisoformat(end) - start if end else timedelta.max
    return event["source"] != "ncku", _date_only(event), length


def dedupe(events):
    groups = {}
    for event in sorted(events, key=_rank):
        kept = groups.setdefault((_norm(event["title"]), event["start_time"][:10]), [])
        if not any(_same(event, other) for other in kept):
            kept.append(event)
    result = [event for kept in groups.values() for event in kept]
    return sorted(result, key=lambda e: (e["start_time"], e["id"]))
