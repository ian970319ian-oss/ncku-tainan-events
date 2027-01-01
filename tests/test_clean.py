import re
from datetime import datetime

import pytest

from scraper import clean

NOW = datetime(2027, 1, 10, 12, 0, tzinfo=clean.TAIPEI)


def event(**values):
    base = dict(id="ncku-1", title="活動", source="ncku", location="成功廳",
                start_time="2027-01-20T19:30:00+08:00", end_time="2027-01-20T21:00:00+08:00")
    return clean.make_event(**{**base, **values})


# ---------- 日期解析 ----------

@pytest.mark.parametrize("text, expected", [
    ("2027/01/11 14:00", "2027-01-11T14:00:00+08:00"),
    ("2026-08-28 00:00:00", "2026-08-28T00:00:00+08:00"),
    (" 2027/01/11 ", "2027-01-11T00:00:00+08:00"),
    ("2027-01-11T14:00:00", "2027-01-11T14:00:00+08:00"),
    ("2027/01/31 24:00", "2027-02-01T00:00:00+08:00"),
])
def test_parse_dt(text, expected):
    assert clean.iso(clean.parse_dt(text)) == expected


@pytest.mark.parametrize("text", [None, "", "---", "2027/02/30 10:00", "116/01/11 14:00", "即日起", "2027/02/30 24:00"])
def test_parse_dt_unknown_is_none(text):
    assert clean.parse_dt(text) is None


def test_end_before_start_is_unknown():
    start, end = clean.parse_dt("2027/01/11 14:00"), clean.parse_dt("2027/01/11 12:00")
    assert clean.valid_end(start, end) is None


# ---------- 截止判斷 ----------

@pytest.mark.parametrize("deadline, closed", [
    ("2027-01-10T11:59:00+08:00", True),
    ("2027-01-10T12:00:00+08:00", True),
    ("2027-01-10T12:01:00+08:00", False),
    ("2027-01-10T04:30:00+00:00", False),  # 台北 12:30
    (None, False),  # 不明：仍顯示
])
def test_is_closed(deadline, closed):
    assert clean.is_closed(event(register_deadline=deadline), NOW) is closed


@pytest.mark.parametrize("slots, expected", [(0, False), (1, True), (None, True)])
def test_full_events_are_not_open(slots, expected):
    assert clean.is_open(event(remaining_slots=slots), NOW) is expected


@pytest.mark.parametrize("start, end, past", [
    ("2027-01-09T10:00:00+08:00", "2027-01-09T12:00:00+08:00", True),
    ("2027-01-01T00:00:00+08:00", "2027-01-10T00:00:00+08:00", False),  # 最後一天仍算有效
    ("2027-01-09T10:00:00+08:00", None, True),
    ("2027-01-10T08:00:00+08:00", None, False),
])
def test_is_past(start, end, past):
    assert clean.is_past(event(start_time=start, end_time=end), NOW) is past


# ---------- 去重 ----------

def test_dedupe_ignores_punctuation_and_width():
    a, b = event(title="臺南《新年》音樂會２０２７"), event(id="ncku-2", title="台南 新年音樂會 2027")
    assert len(clean.dedupe([a, b])) == 1


def test_dedupe_keeps_different_sessions_and_venues():
    events = [event(), event(id="ncku-2", start_time="2027-01-21T19:30:00+08:00", end_time=None),
              event(id="ncku-3", location="總圖書館")]
    assert len(clean.dedupe(events)) == 3


def test_dedupe_across_sources_prefers_ncku():
    other = event(id="moc-1", source="moc", location="國立成功大學成功廳")
    assert [e["id"] for e in clean.dedupe([other, event()])] == ["ncku-1"]


def test_dedupe_prefers_exact_session_over_long_range():
    long = event(id="moc-long", source="moc", end_time="2029-12-30T00:00:00+08:00")
    short = event(id="moc-short", source="moc")
    assert [e["id"] for e in clean.dedupe([long, short])] == ["moc-short"]


def test_dedupe_across_sources_prefers_exact_time_over_date_only():
    times = ["2027-01-20T00:00:00+08:00", "2027-01-20T10:00:00+08:00", "2027-01-20T15:00:00+08:00"]
    day_only = event(id="tad-1", source="tad", start_time=times[0], end_time=None)
    sessions = [event(id=f"moc-{i}", source="moc", start_time=t, end_time=None) for i, t in enumerate(times[1:])]
    assert [e["id"] for e in clean.dedupe([day_only, *sessions])] == ["moc-0", "moc-1"]


# ---------- 費用 ----------

@pytest.mark.parametrize("text, expected", [
    ("費用：免付費，可自備餐點", True),
    ("邀請市民免費走進音樂廳", True),
    ("已上服務皆不需費用", True),
    ("報名費：500元", False),
    ("學生免費入場", None),          # 只有特定對象
    ("現場提供免費茶飲", None),      # 免費的不是活動
    ("本活動非免費參加", None),
    ("改採不售票形式", None),        # 非售票不等於免費
    ("第一名：獎金新臺幣 40,000 元", None),
    ("免費參加\n報名費：100元", None),
    ("", None),
])
def test_fee_from_text(text, expected):
    assert clean.fee_from_text(text)[0] is expected


def test_long_fee_note_keeps_whole_clause():
    text = "長" * 50 + "公益計畫】，誠摯邀請市民免費走進音樂廳，在旋律中迎接新年。"
    assert clean.fee_from_text(text) == (True, "誠摯邀請市民免費走進音樂廳")


# ---------- 文字安全 ----------

def test_summarize_removes_contacts_and_truncates():
    text = "歡迎參加\n承辦人：王小明\n洽 a.b@example.com 或 06-2757575 #51626 或 0912345678"
    assert clean.summarize(text) == "歡迎參加 洽 或 或"
    assert len(clean.summarize("字" * 500)) == 201


@pytest.mark.parametrize("contact", [
    "聯絡窗口：王小明 0912.345.678", "洽詢：陳小姐 轉 50123", "請寄 abc＠mail.example.com",
    "電話 ０６－２７５７５７５", "撥 +886-912-345-678",
])
def test_contact_variants_are_removed(contact):
    text = clean.summarize(f"精彩演出。{contact}。歡迎參加。")
    assert text.startswith("精彩演出。") and text.endswith("歡迎參加。")
    assert not re.search(r"王小明|陳小姐|\d{3}|@", text)


def test_contacts_are_removed_from_short_fields():
    e = event(price_note="洽 0912-345-678", location="雲平大樓 27604")
    assert (e["price_note"], e["location"]) == ("洽", "雲平大樓 27604")


@pytest.mark.parametrize("url", ["javascript:alert(1)", "data:text/html,x", "/a", "", None])
def test_safe_url_rejects(url):
    assert clean.safe_url(url) is None


@pytest.mark.parametrize("field", ["id", "title", "start_time"])
def test_missing_required_field_is_rejected(field):
    with pytest.raises(ValueError):
        event(**{field: None})


def test_half_emoji_does_not_break_saving():
    e = event(title="音樂會\ud83c", description="好聽\ud83c")
    assert (e["title"], e["description"]) == ("音樂會", "好聽")


def test_parse_each_skips_bad_records_but_not_a_changed_format():
    assert clean.parse_each(["1", "x", "3"], int, "測試") == [1, 3]
    with pytest.raises(ValueError):
        clean.parse_each(["1", "x", "y"], int, "測試")


def test_unknown_field_is_rejected():
    with pytest.raises(ValueError):
        clean.make_event(tittle="打錯")
