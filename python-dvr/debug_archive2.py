
from dvrip import DVRIPCam
from getpass import getpass
from pathlib import Path
import json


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
FPS = ENV.get("FPS", "12")
OUTPUT_DIR = ENV.get("OUTPUT_DIR", "")

cam = DVRIPCam(
    "192.168.0.138",
    user="rxpp",
    password=getpass("Password: ")
)

try:
    if not cam.login():
        raise RuntimeError("Login failed")

    print("Camera time:", cam.get_time())

    # Именно дата, на которую есть записи в iCSee
    start = "2026-12-23 00:00:00"
    end   = "2026-12-23 23:59:59"

    for codec in ["h265", "h264", "mpeg4"]:

        request = {
            "Name": "OPFileQuery",
            "OPFileQuery": {
                "BeginTime": start,
                "EndTime": end,
                "Channel": 0,
                "DriverTypeMask": "0x0000FFFF",
                "Event": "*",
                "StreamType": "0x00000000",
                "Type": codec
            }
        }

        print("\n" + "=" * 50)
        print("CODEC:", codec)

        result = cam.send(1440, request)

        print(json.dumps(
            result,
            ensure_ascii=False,
            indent=2
        ))

        if result and result.get("Ret") in (100, 110, 111):
            print("POSSIBLE RECORDINGS FOUND!")
            break

finally:
    cam.close()
