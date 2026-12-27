from datetime import datetime

CODECS = ("h265", "h264", "mpeg4")


def parse_camera_time_ms(value):
    try:
        return int(datetime.strptime(value, "%Y-%m-%d %H:%M:%S").timestamp() * 1000)
    except (TypeError, ValueError):
        return None


def find_files(cam, start, end, channel, on_progress=None):
    """Return (codec, recordings) from the camera for the given time range.

    When on_progress is provided, it is called after every OPFileQuery page with
    {"percent": 0..99, "count": unique_recordings_seen_so_far}.
    """
    if on_progress is None:
        for codec in CODECS:
            files = cam.list_local_files(start, end, codec, channel=channel)
            if files:
                return codec, files
        return CODECS[0], []

    start_ms = parse_camera_time_ms(start)
    end_ms = parse_camera_time_ms(end)
    seen = set()
    original_send = cam.send

    def send_with_progress(qcode, *args, **kwargs):
        data = original_send(qcode, *args, **kwargs)
        if qcode == 1440 and isinstance(data, dict):
            items = data.get("OPFileQuery") or []
            if items:
                for item in items:
                    key = (
                        item.get("FileName"),
                        item.get("BeginTime"),
                        item.get("EndTime"),
                        item.get("FileLength"),
                    )
                    seen.add(key)
                last_ms = parse_camera_time_ms(items[-1].get("BeginTime"))
                percent = 0
                if start_ms is not None and end_ms is not None and end_ms > start_ms and last_ms is not None:
                    ratio = (last_ms - start_ms) / (end_ms - start_ms)
                    percent = int(max(1, min(99, ratio * 100)))
                on_progress({"phase": "listing", "percent": percent, "count": len(seen)})
        return data

    cam.send = send_with_progress
    try:
        for codec in CODECS:
            files = cam.list_local_files(start, end, codec, channel=channel)
            if files:
                return codec, files
        return CODECS[0], []
    finally:
        cam.send = original_send
