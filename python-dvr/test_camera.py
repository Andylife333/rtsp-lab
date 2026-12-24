
from dvrip import DVRIPCam
from getpass import getpass
import json

IP = "192.168.0.138"
USER = "rxpp"

password = getpass("Password: ")

cam = DVRIPCam(IP, user=USER, password=password)

try:
    print("Connecting...")

    if not cam.login():
        raise RuntimeError("Login failed")

    print("Login successful!")
    print("Camera time:", cam.get_time())

    start = "2026-12-24 00:00:00"
    end = "2026-12-25 00:00:00"

    for filetype in ("h264", "h265"):
        print(f"\nSearching {filetype}...")

        files = cam.list_local_files(
            start,
            end,
            filetype,
            channel=0
        )

        print("Found:", len(files))

        for item in files:
            print(json.dumps(
                item,
                ensure_ascii=False,
                indent=2
            ))

        if files:
            break

finally:
    cam.close()
