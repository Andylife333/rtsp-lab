"""List camera recordings for a time range without downloading them.

Outputs a single RESULT:<json> line on stdout:
{"camera": 1, "total": N, "days": [{"date": "YYYY-MM-DD", "count": N, "durationMs": N, "sizeBytes": N}]}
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
        recordings = []
        for item in files:
            begin_time = item.get("BeginTime", "")
            end_time = item.get("EndTime", "")
            day = begin_time[:10]
            if len(day) != 10:
                continue
            entry = days.setdefault(day, {"date": day, "count": 0, "durationMs": 0, "sizeBytes": 0})
            entry["count"] += 1
            raw_length = item.get("FileLength")
            try:
                if isinstance(raw_length, str):
                    value = int(raw_length, 0)
                else:
                    value = int(raw_length or 0)
            except (TypeError, ValueError):
                try:
                    value = int(str(raw_length), 16)
                except (TypeError, ValueError):
                    value = 0
            # Cameras report FileLength in KB
            size_bytes = max(0, value) * 1024
            entry["sizeBytes"] += size_bytes
            started_at = parse_time_ms(begin_time)
            ended_at = parse_time_ms(end_time)
            duration_ms = 0
            if started_at is not None and ended_at is not None and ended_at > started_at:
                duration_ms = ended_at - started_at
                entry["durationMs"] += duration_ms
            recordings.append({
                "date": day,
                "beginTime": begin_time,
                "endTime": end_time,
                "startedAt": started_at,
                "endedAt": ended_at,
                "durationMs": duration_ms,
                "sizeBytes": size_bytes,
                "fileName": item.get("FileName") or "",
            })

        payload = {
            "camera": camera_number,
            "total": len(files),
            "days": [days[key] for key in sorted(days)],
            "recordings": recordings,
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
