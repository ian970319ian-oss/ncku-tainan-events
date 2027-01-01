"""執行：python -m scraper   （加 --moc-file 檔案 可用已下載的文化部 JSON）"""
import argparse
import json
import os
import sys
from datetime import datetime
from pathlib import Path

from . import clean, health, moc, ncku, tad
from .fetch import Client

OUTPUT = Path(__file__).resolve().parent.parent / "site" / "data" / "events.json"


def load(path):
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    return {"sources": {}, "events": []}


def save(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(".tmp")  # 先寫暫存檔再取代，避免中斷時留下半個檔案
    temp.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    temp.replace(path)


def update_source(name, get_events, old, now):
    """成功就換新資料；失敗就保留該來源上次的資料。"""
    previous = [e for e in old["events"] if e["source"] == name]
    status = dict(old["sources"].get(name, {"fetched_at": None}))
    status["attempted_at"] = clean.iso(now)
    try:
        events = get_events(previous)
        reason = health.problem(events, previous, status["fetched_at"], now)
        if reason:
            raise ValueError(reason)
        status.update(ok=True, fetched_at=clean.iso(now))
        print(f"{name}：取得 {len(events)} 筆")
    except Exception as error:  # 任何來源的錯誤都不可影響其他來源
        events = previous
        status["ok"] = False
        message = f"{name}：失敗，保留上次的 {len(events)} 筆。原因：{type(error).__name__}: {error}"
        print(message, file=sys.stderr)
        if os.environ.get("GITHUB_ACTIONS"):  # 讓原因直接顯示在 Actions 的執行摘要
            print("::warning::" + " ".join(message.split()))
    return events, status


def attempted_today(old, name, now):
    last = old["sources"].get(name, {}).get("attempted_at")
    return last is not None and datetime.fromisoformat(last).date() == now.date()


def run(old, now, client, moc_file=None):
    ncku_events, ncku_status = update_source("ncku", lambda prev: ncku.fetch(client, now, prev), old, now)
    tad_events, tad_status = update_source("tad", lambda prev: tad.parse(tad.fetch(client), now), old, now)

    if moc_file:
        when = datetime.fromtimestamp(moc_file.stat().st_mtime, clean.TAIPEI)
        raw = lambda: json.loads(moc_file.read_text(encoding="utf-8"))
    else:
        when, raw = now, lambda: moc.fetch(client)
    if not moc_file and attempted_today(old, "moc", now):
        moc_events = [e for e in old["events"] if e["source"] == "moc"]
        moc_status = old["sources"]["moc"]
        print(f"moc：今天已請求過，沿用 {len(moc_events)} 筆")
    else:
        moc_events, moc_status = update_source("moc", lambda prev: moc.parse(raw(), when), old, when)

    events = ncku_events + moc_events + tad_events
    merged = clean.dedupe(e for e in events if not clean.is_past(e, now))
    return {
        "generated_at": clean.iso(now),
        "sources": {"ncku": ncku_status, "moc": moc_status, "tad": tad_status},
        "events": merged,
    }


def main():
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="更新活動資料")
    parser.add_argument("--moc-file", type=Path, help="改用本機的文化部 JSON，不連線")
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()

    now = datetime.now(clean.TAIPEI)
    data = run(load(args.output), now, Client(), args.moc_file)
    save(args.output, data)
    opened = sum(clean.is_open(e, now) for e in data["events"])
    print(f"寫入 {args.output}：{len(data['events'])} 筆，其中 {opened} 筆未截止且未額滿")


if __name__ == "__main__":
    main()
