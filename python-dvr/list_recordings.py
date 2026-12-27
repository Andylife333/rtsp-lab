"""List camera recordings for a time range without downloading them.

Outputs a single RESULT:<json> line on stdout:
{"camera": 1, "total": N, "days": [{"date": "YYYY-MM-DD", "count": N, "durationMs": N}]}
"""
from datetime import datetime
from getpass import getpass
import argparse
import json
import os
import sys

from camera_records import find_files
from dvrip import DVRIPCam


def log(message):
    print(message, file=sys.stderr, flush=True)


def emit_progress(phase, **extra):
    payload = {"phase": phase}
    payload.update(extra)
    print("PROGRESS:" + json.dumps(payload, ensure_ascii=False), flush=True)


def parse_time_ms(value):
    try:
        dt = datetime.strptime(value, "%Y-%m-%d %H:%M:%S")
        return int(dt.timestamp() * 1000)
    except (TypeError, ValueError):
        return None


def main():
    parser = argparse.ArgumentParser(description="List camera archive recordings (no download)")
    parser.add_argument("--start", required=True)
    parser.add_argument("--end", required=True)
    parser.add_argument("--host", default="192.168.0.138")
    parser.add_argument("--user", default="rxpp")
    parser.add_argument("--camera", default="1", help="1-based camera number (Stream #N)")
    parser.add_argument("--channel", type=int, default=0)
    args = parser.parse_args()

    try:
        camera_number = int(args.camera)
    except ValueError:
        log(f"Invalid camera number: {args.camera}")
        sys.exit(1)

    if "DVR_PASSWORD" in os.environ:
        password = os.environ["DVR_PASSWORD"]
    else:
        password = getpass("Password: ")

    cam = DVRIPCam(
        args.host,
        user=args.user,
        password=password,
    )

    try:
        emit_progress("connecting", percent=0, count=0)
        if not cam.login():
            raise RuntimeError("Login failed")

        emit_progress("listing", percent=0, count=0)
        _, files = find_files(
            cam,
            args.start,
            args.end,
            args.channel,
            on_progress=lambda info: emit_progress(info["phase"], percent=info["percent"], count=info["count"]),
        )
        days = {}
        for item in files:
            begin_time = item.get("BeginTime", "")
            end_time = item.get("EndTime", "")
            day = begin_time[:10]
            if len(day) != 10:
                continue
            entry = days.setdefault(day, {"date": day, "count": 0, "durationMs": 0})
            entry["count"] += 1
            started_at = parse_time_ms(begin_time)
            ended_at = parse_time_ms(end_time)
            if started_at is not None and ended_at is not None and ended_at > started_at:
                entry["durationMs"] += ended_at - started_at

        payload = {
            "camera": camera_number,
            "total": len(files),
            "days": [days[key] for key in sorted(days)],
        }
        emit_progress("done", percent=100, count=len(files))
        print("RESULT:" + json.dumps(payload, ensure_ascii=False), flush=True)
    finally:
        try:
            cam.close()
        except Exception:
            pass


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        log(f"List error: {exc}")
        sys.exit(1)
