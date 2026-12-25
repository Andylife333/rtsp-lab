
from dvrip import DVRIPCam
from getpass import getpass
from pathlib import Path
from datetime import datetime
import argparse
import json
import os
import re
import subprocess
import sys


def load_env(path):
    """Простой парсер общего .env (KEY = "value" / KEY = value)."""
    values = {}
    if not path.exists():
        return values
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        values[key] = value
    return values


ENV = load_env(Path(__file__).resolve().parent.parent / ".env")
FPS = os.environ.get("FPS", ENV.get("FPS", "12"))
OUTPUT_DIR_VALUE = os.environ.get("OUTPUT_DIR", ENV.get("OUTPUT_DIR", ""))
OUTPUT_DIR = Path(OUTPUT_DIR_VALUE).expanduser() if OUTPUT_DIR_VALUE else None

CODECS = ("h265", "h264", "mpeg4")


def emit_progress(phase, **extra):
    payload = {"phase": phase}
    payload.update(extra)
    print("PROGRESS:" + json.dumps(payload, ensure_ascii=False), flush=True)


def log(message):
    print(message, file=sys.stderr, flush=True)


def parse_time_ms(value):
    try:
        dt = datetime.strptime(value, "%Y-%m-%d %H:%M:%S")
        return int(dt.timestamp() * 1000)
    except (TypeError, ValueError):
        return None


def safe_filename(value):
    return re.sub(r'[<>:"/\\|?*]', "_", str(value))


def make_mp4(source, destination, codec, fps):
    command = [
        "ffmpeg",
        "-y",
        "-r", str(fps),
        "-i", str(source),
        "-map", "0:v:0",
        "-c:v", "copy",
    ]
    if codec == "h264":
        command += ["-tag:v", "avc1"]
    else:
        # Re-encode HEVC/MPEG-4 to H.264 so the MP4 plays in all browsers
        command += [
            "-c:v", "libx264",
            "-preset", "veryfast",
            "-crf", "23",
            "-pix_fmt", "yuv420p",
        ]
    command += ["-movflags", "+faststart", str(destination)]

    try:
        result = subprocess.run(
            command,
            capture_output=True,
            text=True,
        )
    except FileNotFoundError:
        log("ffmpeg not found: install ffmpeg and add it to PATH")
        return False

    if result.returncode == 0 and destination.exists() and destination.stat().st_size > 0:
        return True

    log("Failed to create MP4:")
    log(result.stderr[-2000:])
    destination.unlink(missing_ok=True)
    return False


def make_thumbnail(video_path, thumb_path):
    command = [
        "ffmpeg",
        "-y",
        "-ss", "0.5",
        "-i", str(video_path),
        "-frames:v", "1",
        "-vf", "scale='min(320,iw)':-2",
        "-q:v", "4",
        str(thumb_path),
    ]
    try:
        result = subprocess.run(command, capture_output=True, text=True)
        return result.returncode == 0 and thumb_path.exists() and thumb_path.stat().st_size > 0
    except FileNotFoundError:
        return False


def find_existing_recording(day_dir, folder_name, begin_time, original_name):
    exact = day_dir / folder_name
    if (exact / "video.mp4").exists():
        return exact
    if not day_dir.exists():
        return None
    prefix = folder_name.rsplit("_", 1)[0] + "_"
    for child in sorted(day_dir.iterdir()):
        if not child.is_dir() or not child.name.startswith(prefix):
            continue
        mp4 = child / "video.mp4"
        if not mp4.exists():
            continue
        meta_path = child / "meta.json"
        if meta_path.exists():
            try:
                meta = json.loads(meta_path.read_text(encoding="utf-8"))
            except Exception:
                meta = {}
            if meta.get("beginTime") == begin_time or (
                original_name and meta.get("fileName") == original_name
            ):
                return child
    return None


def find_files(cam, start, end, channel):
    for codec in CODECS:
        files = cam.list_local_files(start, end, codec, channel=channel)
        if files:
            return codec, files
    return CODECS[0], []


def main():
    parser = argparse.ArgumentParser(description="Download and convert camera archive recordings")
    parser.add_argument("--start", default="2026-12-23 00:00:00")
    parser.add_argument("--end", default="2026-12-23 23:59:59")
    parser.add_argument("--host", default="192.168.0.138")
    parser.add_argument("--user", default="rxpp")
    parser.add_argument("--camera", default="1", help="1-based camera number (Stream #N)")
    parser.add_argument("--channel", type=int, default=0)
    args = parser.parse_args()

    if OUTPUT_DIR is None:
        log("OUTPUT_DIR is not set in .env")
        sys.exit(1)

    try:
        camera_number = int(args.camera)
    except ValueError:
        log(f"Invalid camera number: {args.camera}")
        sys.exit(1)

    if "DVR_PASSWORD" in os.environ:
        password = os.environ["DVR_PASSWORD"]
    else:
        password = getpass("Password: ")

    camera_folder = f"camera_{camera_number:03d}"
    camera_dir = OUTPUT_DIR / camera_folder

    emit_progress("listing", index=0, total=0, processed=0, camera=camera_number)

    cam = DVRIPCam(
        args.host,
        user=args.user,
        password=password,
    )

    try:
        if not cam.login():
            raise RuntimeError("Login failed")

        codec, files = find_files(cam, args.start, args.end, args.channel)
        total = len(files)

        if not total:
            emit_progress("done", index=0, total=0, processed=0, failed=0, camera=camera_number)
            return

        # Sort by recording start time to keep record numbers stable
        files.sort(key=lambda item: item.get("BeginTime", ""))
        emit_progress("found", index=0, total=total, processed=0, camera=camera_number)

        processed = 0
        failed = 0

        for index, item in enumerate(files, 1):
            begin_time = item.get("BeginTime", "")
            end_time = item.get("EndTime", "")
            original_name = item.get("FileName", "")

            try:
                dt = datetime.strptime(begin_time, "%Y-%m-%d %H:%M:%S")
                day_key = dt.strftime("%Y-%m-%d")
                time_key = dt.strftime("%H-%M-%S")
            except ValueError:
                dt = datetime.now()
                day_key = dt.strftime("%Y-%m-%d")
                time_key = dt.strftime("%H-%M-%S")
                begin_time = dt.strftime("%Y-%m-%d %H:%M:%S")
                end_time = begin_time

            folder_name = f"{time_key}_{index:04d}"
            day_dir = camera_dir / day_key
            existing = find_existing_recording(day_dir, folder_name, begin_time, original_name)
            if existing is not None:
                source_leftover = existing / f"source.{codec}"
                source_leftover.unlink(missing_ok=True)
                processed += 1
                emit_progress(
                    "item-done",
                    index=index,
                    total=total,
                    processed=processed,
                    failed=failed,
                    camera=camera_number,
                    item=str(existing.relative_to(OUTPUT_DIR)),
                    skipped=True,
                )
                continue

            rec_dir = day_dir / folder_name
            rec_dir.mkdir(parents=True, exist_ok=True)
            source_path = rec_dir / f"source.{codec}"
            mp4_path = rec_dir / "video.mp4"
            meta_path = rec_dir / "meta.json"

            emit_progress(
                "downloading",
                index=index,
                total=total,
                processed=processed,
                failed=failed,
                camera=camera_number,
                item=original_name,
            )

            try:
                if not source_path.exists() or source_path.stat().st_size == 0:
                    cam.download_file(
                        begin_time,
                        end_time,
                        original_name,
                        str(source_path),
                    )
                    if not source_path.exists() or source_path.stat().st_size == 0:
                        raise RuntimeError("Downloaded file is empty")

                emit_progress(
                    "transcoding",
                    index=index,
                    total=total,
                    processed=processed,
                    failed=failed,
                    camera=camera_number,
                    item=original_name,
                )

                if not make_mp4(source_path, mp4_path, codec, FPS):
                    raise RuntimeError("ffmpeg failed")
                make_thumbnail(mp4_path, rec_dir / "thumb.jpg")

                started_at = parse_time_ms(begin_time)
                ended_at = parse_time_ms(end_time)
                if started_at is None:
                    started_at = int(dt.timestamp() * 1000)
                if ended_at is None or ended_at < started_at:
                    ended_at = started_at
                meta = {
                    "startedAt": started_at,
                    "endedAt": ended_at,
                    "durationMs": ended_at - started_at,
                    "beginTime": begin_time,
                    "endTime": end_time,
                    "camera": camera_folder,
                    "codec": codec,
                    "fileName": original_name,
                    "fps": str(FPS),
                }
                meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
                source_path.unlink(missing_ok=True)
                processed += 1
                emit_progress(
                    "item-done",
                    index=index,
                    total=total,
                    processed=processed,
                    failed=failed,
                    camera=camera_number,
                    item=str(mp4_path.relative_to(OUTPUT_DIR)),
                )
            except Exception as error:
                failed += 1
                processed += 1
                log(f"[{index}/{total}] {begin_time} — failed: {error}")
                emit_progress(
                    "item-done",
                    index=index,
                    total=total,
                    processed=processed,
                    failed=failed,
                    camera=camera_number,
                    error=str(error),
                )

        emit_progress("done", index=total, total=total, processed=processed, failed=failed, camera=camera_number)
    finally:
        try:
            cam.close()
        except Exception:
            pass


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        log(f"Archive error: {exc}")
        emit_progress("error", error=str(exc))
        sys.exit(1)
