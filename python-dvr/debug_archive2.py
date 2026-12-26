
from dvrip import DVRIPCam
from getpass import getpass
from pathlib import Path
from datetime import datetime
import argparse
import json
import os
import re
import struct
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


def copy_stream_part(src, dst, length, chunk_size=65536):
    copied = 0
    remaining = length
    while remaining > 0:
        chunk = src.read(min(chunk_size, remaining))
        if not chunk:
            break
        dst.write(chunk)
        copied += len(chunk)
        remaining -= len(chunk)
    return copied


def skip_stream_part(src, length, chunk_size=65536):
    remaining = length
    while remaining > 0:
        chunk = src.read(min(chunk_size, remaining))
        if not chunk:
            break
        remaining -= len(chunk)


def demux_xm_media(source, temp_dir, codec):
    """Extract video and G.711A audio from XM DVRIP playback frames."""
    if codec not in ("h265", "h264", "mpeg4"):
        return None
    video_path = temp_dir / f"video_src.{codec}"
    audio_path = temp_dir / "audio_src.g711a"
    video_frames = 0
    audio_frames = 0
    video_bytes = 0
    audio_bytes = 0
    is_xm = True

    with source.open("rb") as src, video_path.open("wb") as video_out, audio_path.open("wb") as audio_out:
        while True:
            head = src.read(4)
            if len(head) < 4:
                break
            data_type = struct.unpack(">I", head)[0]

            if data_type in (0x1FC, 0x1FE):
                rest = src.read(12)
                if len(rest) < 12:
                    break
                media, fps, width, height, timestamp, length = struct.unpack("BBBBII", rest)
                copied = copy_stream_part(src, video_out, length)
                video_bytes += copied
                video_frames += 1
                if copied != length:
                    break
            elif data_type == 0x1FD:
                rest = src.read(4)
                if len(rest) < 4:
                    break
                (length,) = struct.unpack("I", rest)
                copied = copy_stream_part(src, video_out, length)
                video_bytes += copied
                video_frames += 1
                if copied != length:
                    break
            elif data_type == 0x1FA:
                rest = src.read(4)
                if len(rest) < 4:
                    break
                media, sample_rate, length = struct.unpack("BBH", rest)
                if media == 0x0E:
                    copied = copy_stream_part(src, audio_out, length)
                    audio_bytes += copied
                    audio_frames += 1
                else:
                    copied = 0
                    skip_stream_part(src, length)
                if copied != length and media == 0x0E:
                    break
            elif data_type == 0x1F9:
                rest = src.read(4)
                if len(rest) < 4:
                    break
                media, n, length = struct.unpack("BBH", rest)
                skip_stream_part(src, length)
            else:
                if video_frames > 0:
                    break
                is_xm = False
                break

    if not is_xm or video_frames == 0 or video_bytes == 0:
        video_path.unlink(missing_ok=True)
        audio_path.unlink(missing_ok=True)
        return None

    audio = audio_path if audio_frames > 0 and audio_bytes > 0 else None
    if audio is None:
        audio_path.unlink(missing_ok=True)

    return {
        "video": video_path,
        "audio": audio,
        "audio_frames": audio_frames,
        "input_format": {"h265": "hevc", "h264": "h264", "mpeg4": "mpeg4"}.get(codec),
    }


def make_mp4(source, destination, codec, fps, audio=None, input_format=None):
    command = [
        "ffmpeg",
        "-y",
        "-r", str(fps),
    ]
    if input_format:
        command += ["-f", input_format]
    command += ["-i", str(source)]
    if audio is not None:
        command += ["-f", "alaw", "-ar", "8000", "-ac", "1", "-i", str(audio)]
    command += ["-map", "0:v:0"]
    if audio is not None:
        command += ["-map", "1:a:0"]
    else:
        command += ["-map", "0:a:0?"]
    if codec == "h264":
        command += ["-c:v", "copy", "-tag:v", "avc1"]
    else:
        # Re-encode HEVC/MPEG-4 to H.264 so the MP4 plays in all browsers
        command += [
            "-c:v", "libx264",
            "-preset", "ultrafast",
            "-crf", "24",
            "-threads", "2",
            "-pix_fmt", "yuv420p",
        ]
    if audio is not None:
        command += [
            "-c:a", "aac",
            "-b:a", "96k",
            "-ar", "44100",
            "-ac", "1",
        ]
    else:
        command += [
            "-c:a", "aac",
            "-b:a", "96k",
            "-ar", "44100",
            "-ac", "1",
        ]
    temp_destination = destination.parent / f".{destination.name}.tmp.mp4"
    temp_destination.unlink(missing_ok=True)
    command += ["-movflags", "+faststart", str(temp_destination)]

    try:
        result = subprocess.run(
            command,
            capture_output=True,
            text=True,
        )
    except FileNotFoundError:
        log("ffmpeg not found: install ffmpeg and add it to PATH")
        return False

    if result.returncode == 0 and temp_destination.exists() and temp_destination.stat().st_size > 0:
        temp_destination.replace(destination)
        return True

    log("Failed to create MP4:")
    log(result.stderr[-2000:])
    temp_destination.unlink(missing_ok=True)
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


def read_meta(meta_path):
    if not meta_path.exists():
        return {}
    try:
        return json.loads(meta_path.read_text(encoding="utf-8"))
    except Exception:
        return {}


def is_current_recording(rec_dir):
    if not (rec_dir / "video.mp4").exists():
        return False
    meta = read_meta(rec_dir / "meta.json")
    # Older archive downloads lack hasAudio; re-download them once to get sound
    return "hasAudio" in meta


def find_existing_recording(day_dir, folder_name, begin_time, original_name):
    exact = day_dir / folder_name
    if is_current_recording(exact):
        return exact
    if not day_dir.exists():
        return None
    prefix = folder_name.rsplit("_", 1)[0] + "_"
    for child in sorted(day_dir.iterdir()):
        if not child.is_dir() or not child.name.startswith(prefix):
            continue
        if not is_current_recording(child):
            continue
        meta = read_meta(child / "meta.json")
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
                (existing / f"source.{codec}").unlink(missing_ok=True)
                (existing / f"source.{codec}.part").unlink(missing_ok=True)
                (existing / f"video_src.{codec}").unlink(missing_ok=True)
                (existing / "audio_src.g711a").unlink(missing_ok=True)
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
            part_path = rec_dir / f"source.{codec}.part"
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
                    part_path.unlink(missing_ok=True)
                    cam.download_file(
                        begin_time,
                        end_time,
                        original_name,
                        str(part_path),
                    )
                    if not part_path.exists() or part_path.stat().st_size == 0:
                        raise RuntimeError("Downloaded file is empty")
                    part_path.replace(source_path)

                emit_progress(
                    "transcoding",
                    index=index,
                    total=total,
                    processed=processed,
                    failed=failed,
                    camera=camera_number,
                    item=original_name,
                )

                demuxed = None
                try:
                    demuxed = demux_xm_media(source_path, rec_dir, codec)
                    video_input = demuxed["video"] if demuxed else source_path
                    audio_input = demuxed["audio"] if demuxed else None
                    input_format = demuxed["input_format"] if demuxed else None
                    if not make_mp4(video_input, mp4_path, codec, FPS, audio_input, input_format):
                        raise RuntimeError("ffmpeg failed")
                finally:
                    if demuxed is not None:
                        demuxed["video"].unlink(missing_ok=True)
                        if demuxed["audio"] is not None:
                            demuxed["audio"].unlink(missing_ok=True)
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
                    "hasAudio": bool(demuxed and demuxed["audio"] is not None),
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
                part_path.unlink(missing_ok=True)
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
