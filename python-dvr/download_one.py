
from dvrip import DVRIPCam
from getpass import getpass
from pathlib import Path
from datetime import datetime
import traceback

IP = "192.168.0.138"
USER = "rxpp"

START = "2026-12-23 00:00:00"
END   = "2026-12-23 23:59:59"

OUT_DIR = Path(r"C:\CameraX6\recordings")

cam = DVRIPCam(
    IP,
    user=USER,
    password=getpass("Camera password: ")
)

try:
    print("Connecting...")

    if not cam.login():
        raise RuntimeError("Login failed")

    print("Connected!")

    print("Searching H265 recordings...")
    files = cam.list_local_files(
        START,
        END,
        "h265",
        channel=0
    )

    print(f"Found {len(files)} recordings")

    if not files:
        raise RuntimeError("No recordings found")

    # Для первого теста скачиваем только один файл
    item = files[0]

    print("\nSelected recording:")
    print("Start:", item["BeginTime"])
    print("End:", item["EndTime"])
    print("Name:", item["FileName"])

    OUT_DIR.mkdir(parents=True, exist_ok=True)

    dt = datetime.strptime(
        item["BeginTime"],
        "%Y-%m-%d %H:%M:%S"
    )

    output = OUT_DIR / (dt.strftime("%Y%m%d_%H%M%S") + ".bin")

    expected_size = int(item["FileLength"], 16)

    print("\nDownloading...")
    print("Expected size:", expected_size, "bytes")

    cam.download_file(
        item["BeginTime"],
        item["EndTime"],
        item["FileName"],
        str(output)
    )

    if output.exists():
        actual_size = output.stat().st_size
        print("\nDownload finished!")
        print("File:", output)
        print("Actual size:", actual_size, "bytes")
        print("Expected size:", expected_size, "bytes")
    else:
        print("ERROR: Output file was not created")

finally:
    cam.close()
    print("Disconnected")
