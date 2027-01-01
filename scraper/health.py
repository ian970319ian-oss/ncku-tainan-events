"""來源改版時常常不會報錯，只會悄悄少資料。和上次的資料比較，差太多就當成失敗。"""
from datetime import datetime, timedelta

from . import clean

WATCHED = ("register_deadline", "end_time", "location", "register_url")
MIN_TITLES = 8  # 活動太少時，少一半很正常，不判斷
ACCEPT_AFTER = timedelta(days=3)  # 連續這麼久都一樣，就相信來源真的變了，不然會永遠卡在舊資料


def problem(new, old, fetched_at, now):
    """回傳異常原因；正常則回傳 None。"""
    new, old = upcoming(new, now), upcoming(old, now)
    before, after = len({e["title"] for e in old}), len({e["title"] for e in new})
    if before < MIN_TITLES or fetched_at is None or now - datetime.fromisoformat(fetched_at) > ACCEPT_AFTER:
        return None
    if after * 2 < before:
        return f"活動從 {before} 個驟減為 {after} 個"
    for field in WATCHED:
        had = sum(e[field] is not None for e in old)
        if had * 2 >= len(old) and all(e[field] is None for e in new):
            return f"欄位 {field} 全部消失，來源可能改版"
    return None


def upcoming(events, now):
    return [e for e in events if not clean.is_past(e, now)]
