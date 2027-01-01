"""有禮貌的 HTTP 用戶端：間隔、逾時、有限次重試。"""
import time
from urllib.parse import urlsplit
from urllib.robotparser import RobotFileParser

import requests

MIN_INTERVAL = 2.0  # 每次請求至少間隔秒數
TIMEOUT = (10, 30)  # (連線, 讀取) 秒數
BOT_NAME = "EventCalendarBot"
USER_AGENT = f"Mozilla/5.0 (compatible; {BOT_NAME}/1.0)"
MAX_RETRY_AFTER = 60
RETRY_STATUS = {429, 500, 502, 503, 504}
RETRY_ERRORS = (
    requests.ConnectionError, requests.Timeout,
    requests.exceptions.ChunkedEncodingError, requests.exceptions.ContentDecodingError,  # 下載到一半中斷
)


class Client:
    def __init__(self, session=None, sleep=time.sleep, clock=time.monotonic):
        self.session = session or requests.Session()
        self.session.headers["User-Agent"] = USER_AGENT
        self._sleep, self._clock = sleep, clock
        self._last = None

    def request(self, method, url, attempts=3, **kwargs):
        retry_after = 0
        for attempt in range(1, attempts + 1):
            self._wait(max(MIN_INTERVAL * attempt, retry_after))  # 重試時等更久
            try:
                resp = self.session.request(method, url, timeout=TIMEOUT, **kwargs)
            except RETRY_ERRORS:
                if attempt == attempts:
                    raise
                continue
            finally:
                self._last = self._clock()
            if resp.status_code in RETRY_STATUS and attempt < attempts:
                header = resp.headers.get("Retry-After", "")  # 對方要求等多久就等多久
                retry_after = min(int(header), MAX_RETRY_AFTER) if header.isdecimal() else 0
                continue
            return resp

    def get_ok(self, method, url, **kwargs):
        resp = self.request(method, url, **kwargs)
        resp.raise_for_status()
        return resp

    def _wait(self, seconds):
        if self._last is not None:
            self._sleep(max(0.0, seconds - (self._clock() - self._last)))


def ensure_allowed(client, url):
    """robots.txt 不允許就丟出例外；404 表示沒有限制。"""
    parts = urlsplit(url)
    resp = client.request("GET", f"{parts.scheme}://{parts.netloc}/robots.txt")
    if resp.status_code in (404, 410):
        return
    resp.raise_for_status()
    rules = RobotFileParser()
    rules.parse(resp.text.splitlines())
    # 要給機器人名稱；給完整 User-Agent 會被當成 "Mozilla"，漏看點名我們的規則
    if not rules.can_fetch(BOT_NAME, url):
        raise PermissionError(f"robots.txt 不允許抓取 {url}")
