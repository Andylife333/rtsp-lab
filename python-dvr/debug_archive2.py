
from dvrip import DVRIPCam
from getpass import getpass
import json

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
