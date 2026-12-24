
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

    request = {
        "Name": "OPFileQuery",
        "OPFileQuery": {
            "BeginTime": "2026-12-24 00:00:00",
            "EndTime": "2026-12-25 00:00:00",
            "Channel": 0,
            "DriverTypeMask": "0x0000FFFF",
            "Event": "*",
            "StreamType": "0x00000000",
            "Type": "h264"
        }
    }

    print("\nSending raw OPFileQuery...")

    result = cam.send(1440, request)

    print("\nRAW CAMERA RESPONSE:")
    print(json.dumps(
        result,
        indent=2,
        ensure_ascii=False
    ))

finally:
    cam.close()
