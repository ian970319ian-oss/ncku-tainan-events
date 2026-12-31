"""有禮貌的 HTTP 用戶端：間隔、逾時、有限次重試。"""
import time
from urllib.parse import urlsplit
from urllib.robotparser import RobotFileParser

import requests

MIN_INTERVAL = 2.0  # 每次請求至少間隔秒數
TIMEOUT = (10, 30)  # (連線, 讀取) 秒數
USER_AGENT = "Mozilla/5.0 (compatible; EventCalendarBot/1.0)"
RETRY_STATUS = {429, 500, 502, 503, 504}


class Client:
    def __init__(self, session=None, sleep=time.sleep, clock=time.monotonic):
        self.session = session or requests.Session()
        self.session.headers["User-Agent"] = USER_AGENT
        self._sleep, self._clock = sleep, clock
        self._last = None

    def request(self, method, url, attempts=3, **kwargs):
        for attempt in range(1, attempts + 1):
            self._wait(MIN_INTERVAL * attempt)  # 重試時等更久
            try:
                resp = self.session.request(method, url, timeout=TIMEOUT, **kwargs)
            except (requests.ConnectionError, requests.Timeout):
                if attempt == attempts:
                    raise
                continue
            finally:
                self._last = self._clock()
            if resp.status_code in RETRY_STATUS and attempt < attempts:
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
    if not rules.can_fetch(USER_AGENT, url):
        raise PermissionError(f"robots.txt 不允許抓取 {url}")
