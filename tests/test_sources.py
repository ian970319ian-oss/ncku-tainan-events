import json
import zipfile
from datetime import datetime, timedelta
from io import BytesIO

import pytest
import requests

from scraper import __main__ as main
from scraper import clean, fetch, health, moc, ncku, tad

NOW = datetime(2027, 1, 1, 6, 0, tzinfo=clean.TAIPEI)
ITEM = {"id": "9", "start": "2027-01-11 14:00:00", "end": "2027-01-11 16:00:00",
        "active_place": "總圖  ", "state_info": "<span>開放報名</span>"}


def page(rows, intro="<p>介紹</p>"):
    cells = "".join(f"<tr><th>\n{k} </th><td> {v} </td></tr>" for k, v in rows.items())
    return f'<div id="tabs-1"><table>{cells}</table></div><div id="tabs-2">{intro}</div>'


ROWS = {"活動名稱": "共讀 &amp; 討論<br>", "承辦人聯絡資訊": "王小明", "承辦人信箱": "x@example.com",
        "報名開始": "2026/08/25 00:00", "報名結束": "2027/01/11 00:00", "正取": "20&nbsp;/&nbsp;60",
        "是否接受校外人員": "是", "參加限制": "[編制內教職員]:全部<br>[非正式人員]:全部<br>[學生]:全部"}


def test_ncku_event():
    e = ncku.parse_event(ITEM, page(ROWS), "演講", NOW)
    assert tuple(e) == clean.FIELDS
    assert (e["title"], e["location"], e["remaining_slots"]) == ("共讀 & 討論", "總圖", 40)
    assert e["register_deadline"] == "2027-01-11T00:00:00+08:00"
    assert e["eligibility"] == "開放校外人士"
    assert e["register_url"].endswith("?c=apply&no=9")
    assert e["is_free"] is None and e["address"] is None
    assert "王小明" not in json.dumps(e, ensure_ascii=False) and "x@example.com" not in json.dumps(e)


def test_ncku_external_registration():
    rows = {"活動名稱": "桌遊", "相關網站": "<a href='https://forms.gle/abc'>網站連結</a>"}
    e = ncku.parse_event(ITEM, page(rows, "<p>對象及人數：本校學生、上限24人</p>"), None, NOW)
    assert e["register_url"] == "https://forms.gle/abc"
    assert e["eligibility"] == "本校學生、上限24人"
    assert e["register_deadline"] is None and e["remaining_slots"] is None


def test_ncku_unsafe_link_falls_back_to_page():
    rows = {"活動名稱": "x", "相關網站": "<a href='javascript:alert(1)'>連結</a>"}
    assert ncku.parse_event(ITEM, page(rows), None, NOW)["register_url"].endswith("no=9")


def test_ncku_empty_registration_window_is_unknown():
    assert ncku.deadline("2026/09/15 00:00", "2026/09/15 00:00") is None


@pytest.mark.parametrize("quota, state, expected", [
    ("30 / 30", "", 0), ("31 / 30", "", 0), ("0 / 0", "", None), (None, "", None), (None, "已額滿", 0)])
def test_ncku_remaining(quota, state, expected):
    assert ncku.remaining(quota, state) == expected


def test_ncku_changed_page_is_an_error():
    with pytest.raises(ValueError):
        ncku.parse_event(ITEM, "<html>維護中</html>", None, NOW)


def test_ncku_stops_when_site_is_down(monkeypatch):
    class Down:
        details = 0

        def get_ok(self, method, url, params, **kwargs):
            if params["m"] == "ajax_query":
                self.details += 1
                raise requests.Timeout()
            resp = requests.Response()
            resp.status_code = 200
            resp._content = json.dumps([ITEM] * 10).encode()
            return resp

    monkeypatch.setattr(ncku, "ensure_allowed", lambda *args: None)
    down = Down()
    with pytest.raises(ValueError):
        ncku.fetch(down, NOW, [])
    assert down.details == 3


def test_ncku_list_failure_keeps_old_category(monkeypatch):
    class NoList:
        def get_ok(self, method, url, params, **kwargs):
            if params["m"] == "read":
                raise requests.Timeout()
            resp = requests.Response()
            resp.status_code = 200
            resp._content = (page(ROWS) if params["m"] == "ajax_query" else json.dumps([ITEM, None])).encode()
            return resp

    monkeypatch.setattr(ncku, "ensure_allowed", lambda *args: None)
    event, = ncku.fetch(NoList(), NOW, [{"id": "ncku-9", "category": "演講"}])
    assert (event["title"], event["category"]) == ("共讀 & 討論", "演講")


def show(**values):
    return {"time": "2027/01/23 14:30:00", "endTime": "2027/01/23 16:00:00", "location": "臺南市新營區",
            "locationName": "演藝廳", "onSales": "Y", "price": "", **values}


def item(*shows):
    return {"UID": "u1", "title": "相聲", "category": "2", "showInfo": list(shows),
            "webSales": "https://example.com/t", "descriptionFilterHtml": "<b>好看</b><script>x</script>"}


def test_moc_one_event_per_tainan_session():
    raw = [item(show(), show(time="2027/01/24 14:30:00"), show(location="臺中市西屯區"),
                show(location="包含嘉義路段、臺南路段"))]
    events = moc.parse(raw, NOW)
    assert [e["id"] for e in events] == ["moc-u1-202701231430", "moc-u1-202701241430"]
    assert events[0]["category"] == "戲劇" and events[0]["description"] == "好看"


def test_moc_same_time_gets_unique_ids():
    events = moc.parse([item(show(), show(locationName="別館"))], NOW)
    assert len({e["id"] for e in events}) == 2


@pytest.mark.parametrize("price, on_sales, expected", [
    ("", "N", None), ("", "Y", None), ("免費", "N", True), ("0", "N", True),
    ("1000↑", "Y", False), ("會員免費;一般100", "Y", None), ("自由樂捐", "N", None)])
def test_moc_fee(price, on_sales, expected):
    assert moc.fee(show(price=price, onSales=on_sales))[0] is expected


def test_moc_bad_record_does_not_lose_the_others():
    broken = [None, {**item(show()), "UID": None, "title": None}, {**item(None, show(time="?"))}]
    events = moc.parse([item(show(price=300), show(time="2027/01/24 14:30:00"), show(time="2027/01/25 14:30:00")), *broken], NOW)
    assert len(events) == 3 and events[0]["is_free"] is False


def test_moc_without_tainan_is_an_error():
    with pytest.raises(ValueError):
        moc.parse([item(show(location="臺中市"))], NOW)


def tad_item(**values):
    return {"EventID": "Event_A1", "EventName": "燈節", "Description": "市集免費參加。洽詢：06-1234567。", "EventClasses": [1],
            "PostalAddress": {"City": "臺南市", "Town": "鹽水區", "StreetAddress": "親水公園"},
            "IsAccessibleForFree": 0, "FeeInfo": "", "WebsiteURL": "https://example.com",
            "StartDateTime": "2027-02-07T00:00:00+08:00", "EndDateTime": "2027-03-08T23:59:59+08:00",
            "EventStatus": "EventScheduled", **values}


def test_tad_event():
    e, = tad.parse([tad_item(), None, tad_item(EventStatus="EventCancelled", EventID=None), tad_item(PostalAddress={"City": "高雄市"}), tad_item(EventStatus="EventCancelled"),
                    tad_item(EventStatus="EventPostponed"), tad_item(StartDateTime=None)], NOW)
    assert (e["id"], e["category"], e["location"]) == ("tad-A1", "節慶活動", "親水公園")
    assert e["address"] == "臺南市鹽水區親水公園"
    assert (e["start_time"], e["end_time"]) == ("2027-02-07T00:00:00+08:00", "2027-03-08T00:00:00+08:00")
    assert e["is_free"] is None and e["price_note"] is None  # 簡介只說市集免費，不代表整個活動免費
    assert e["register_deadline"] is None
    assert e["description"] == "市集免費參加。"


def test_tad_only_town_and_exact_times():
    e, = tad.parse([tad_item(PostalAddress={"City": "臺南市", "Town": "中西區", "StreetAddress": ""}, WebsiteURL="",
                             StartDateTime="2027-02-07T10:00:00+08:00", EndDateTime="2027-02-07T23:59:59+08:00",
                             FeeInfo="免費參加", EventClasses=[2, 212])], NOW)
    assert (e["location"], e["address"], e["register_url"]) == ("中西區", None, None)
    assert e["end_time"] == "2027-02-07T23:59:59+08:00"
    assert (e["is_free"], e["category"]) == (True, "演唱會")


def test_tad_without_tainan_is_an_error():
    with pytest.raises(ValueError):
        tad.parse([tad_item(PostalAddress=None)], NOW)


def test_tad_reads_zip_with_bom():
    buffer = BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("EventList.json", json.dumps({"Events": [tad_item()]}).encode("utf-8-sig"))
    assert tad.fetch(client(404, (200, buffer.getvalue()))[0]) == [tad_item()]


# ---------- 來源失敗與每日一次 ----------

OLD = {"sources": {"moc": {"ok": True, "fetched_at": "2026-12-31T06:00:00+08:00",
                           "attempted_at": "2026-12-31T06:00:00+08:00"}},
       "events": [clean.make_event(id="moc-old", title="舊", source="moc", start_time="2027-02-01T10:00:00+08:00"),
                  clean.make_event(id="moc-gone", title="過期", source="moc", start_time="2026-12-01T10:00:00+08:00")]}


def fail(*args):
    raise requests.ConnectionError("斷線")


def new_ncku(client, now, previous):
    return [clean.make_event(id="ncku-1", title="新", source="ncku", start_time="2027-01-05T10:00:00+08:00")]


def test_failed_source_keeps_old_data(monkeypatch):
    monkeypatch.setattr(ncku, "fetch", new_ncku)
    monkeypatch.setattr(moc, "fetch", fail)
    monkeypatch.setattr(tad, "fetch", lambda client: [tad_item()])
    data = main.run(OLD, NOW, None)
    assert [e["id"] for e in data["events"]] == ["ncku-1", "moc-old", "tad-A1"]
    assert data["sources"]["tad"]["ok"] is True
    assert data["sources"]["moc"]["ok"] is False
    assert data["sources"]["moc"]["fetched_at"] == "2026-12-31T06:00:00+08:00"


def test_moc_is_requested_at_most_once_a_day(monkeypatch):
    calls = []

    def counted(client):
        calls.append(1)
        fail()

    monkeypatch.setattr(ncku, "fetch", new_ncku)
    monkeypatch.setattr(moc, "fetch", counted)
    monkeypatch.setattr(tad, "fetch", fail)
    data = main.run(OLD, NOW, None)
    main.run(data, NOW.replace(hour=20), None)
    assert len(calls) == 1


def upcoming(count, **values):
    return [clean.make_event(**{"id": f"ncku-{i}", "title": f"活動{i}", "source": "ncku", "location": "成功廳",
                                "start_time": "2027-01-20T10:00:00+08:00", **values}) for i in range(count)]


def test_sudden_drop_is_a_problem_until_it_lasts():
    yesterday = clean.iso(NOW - timedelta(days=1))
    assert "驟減" in health.problem(upcoming(4), upcoming(10), yesterday, NOW)
    assert health.problem(upcoming(5), upcoming(10), yesterday, NOW) is None
    assert health.problem(upcoming(1), upcoming(5), yesterday, NOW) is None  # 本來就少，不判斷
    assert health.problem(upcoming(4), upcoming(10), clean.iso(NOW - timedelta(days=4)), NOW) is None


def test_vanished_field_is_a_problem():
    yesterday = clean.iso(NOW - timedelta(days=1))
    assert "location" in health.problem(upcoming(10, location=None), upcoming(10), yesterday, NOW)
    assert health.problem(upcoming(10), upcoming(10), yesterday, NOW) is None


def test_suspicious_update_keeps_old_data():
    old = {"sources": {"ncku": {"ok": True, "fetched_at": "2026-12-31T06:00:00+08:00"}}, "events": upcoming(10)}
    events, status = main.update_source("ncku", lambda previous: upcoming(2), old, NOW)
    assert len(events) == 10 and status["ok"] is False and status["fetched_at"] == "2026-12-31T06:00:00+08:00"


# ---------- HTTP 規範 ----------

class FakeSession:
    def __init__(self, *results):
        self.results, self.headers, self.calls = list(results), {}, 0

    def request(self, method, url, timeout, **kwargs):
        assert timeout
        self.calls += 1
        result = self.results.pop(0)
        if isinstance(result, Exception):
            raise result
        resp = requests.Response()
        resp.status_code, resp._content, *headers = result if isinstance(result, tuple) else (result, b"")
        resp.headers.update(*headers)
        return resp


def client(*results):
    sleeps = []
    session = FakeSession(*results)
    return fetch.Client(session, sleeps.append, lambda: 0.0), session, sleeps


def test_interval_and_retry():
    c, session, sleeps = client(200, 503, 200)
    c.request("GET", "https://a")
    assert c.request("GET", "https://a").status_code == 200
    assert session.calls == 3 and sleeps == [2.0, 4.0]


def test_waits_as_long_as_the_server_asks():
    c, _, sleeps = client((429, b"", {"Retry-After": "30"}), (503, b"", {"Retry-After": "9999"}), 200)
    assert c.request("GET", "https://a").status_code == 200
    assert sleeps == [30, 60]


def test_interrupted_download_is_retried():
    c, session, _ = client(requests.exceptions.ChunkedEncodingError(), 200)
    assert c.request("GET", "https://a").status_code == 200 and session.calls == 2


def test_retry_is_limited():
    c, session, _ = client(*[requests.Timeout()] * 5)
    with pytest.raises(requests.Timeout):
        c.request("GET", "https://a")
    assert session.calls == 3


def test_robots():
    fetch.ensure_allowed(client(404)[0], "https://a/x")
    fetch.ensure_allowed(client((200, b"User-agent: *\nAllow: /"))[0], "https://a/x")
    with pytest.raises(PermissionError):
        fetch.ensure_allowed(client((200, b"User-agent: *\nDisallow: /"))[0], "https://a/x")
    with pytest.raises(PermissionError):  # 點名我們
        fetch.ensure_allowed(client((200, b"User-agent: EventCalendarBot\nDisallow: /\n\nUser-agent: *\nAllow: /"))[0], "https://a/x")
