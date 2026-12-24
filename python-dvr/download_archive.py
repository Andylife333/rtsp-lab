
import os
import re
import getpass
import subprocess
from pathlib import Path
from datetime import datetime

from dvrip import DVRIPCam


# ---------------- НАСТРОЙКИ ----------------

CAMERA_IP = "192.168.0.138"
USERNAME = "rxpp"
CHANNEL = 0

OUTPUT_DIR = Path(r"C:\CameraX6\recordings")

# В полученном файле ffprobe показал avg_frame_rate=25/1.
# Для исходного HEVC используем 25 кадров/с при упаковке в MP4.
FPS = "12"

# --------------------------------------------


def safe_filename(value):
    """Удаляет недопустимые символы из имени файла."""
    return re.sub(r'[<>:"/\\|?*]', "_", str(value))


def make_mp4(source, destination):
    """Упаковывает H.265 в MP4 без перекодирования."""
    ffmpeg = "ffmpeg"

    command = [
        ffmpeg,
        "-y",
        "-r", FPS,
        "-i", str(source),
        "-map", "0:v:0",
        "-c:v", "copy",
        "-tag:v", "hvc1",
        "-movflags", "+faststart",
        str(destination)
    ]

    try:
        result = subprocess.run(
            command,
            capture_output=True,
            text=True
        )

        if result.returncode == 0 and destination.exists():
            print(f"  MP4 создан: {destination.name}")
            return True

        print("  Ошибка создания MP4:")
        print(result.stderr[-2000:])
        return False

    except FileNotFoundError:
        print("  FFmpeg не найден. Оригинал H.265 сохранён.")
        print("  Установи FFmpeg и добавь его в PATH.")
        return False


def main():
    print("=== Архив IP-камеры X6-WEG ===")

    start_date = input(
        "Начальная дата (ГГГГ-ММ-ДД): "
    ).strip()

    end_date = input(
        "Конечная дата (ГГГГ-ММ-ДД): "
    ).strip()

    try:
        datetime.strptime(start_date, "%Y-%m-%d")
        datetime.strptime(end_date, "%Y-%m-%d")
    except ValueError:
        print("Неверный формат даты.")
        return

    if end_date < start_date:
        print("Конечная дата раньше начальной.")
        return

    begin = start_date + " 00:00:00"
    end = end_date + " 23:59:59"

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    password = getpass.getpass("Пароль камеры: ")

    cam = None

    try:
        print("\nПодключение к камере...")

        cam = DVRIPCam(CAMERA_IP, user=USERNAME, password=password)

        if not cam.login():
            print("Не удалось войти в камеру.")
            return

        print("Подключение успешно.")

        print(f"\nПоиск записей: {begin} — {end}")

        files = cam.list_local_files(
            begin,
            end,
            "h265",
            channel=CHANNEL
        )

        if not files:
            print("Записей за этот период не найдено.")
            return

        print(f"Найдено записей: {len(files)}")

        # Отдельная папка для каждого периода
        period_dir = OUTPUT_DIR / (
            start_date.replace("-", "") +
            "_" +
            end_date.replace("-", "")
        )
        period_dir.mkdir(parents=True, exist_ok=True)

        downloaded = 0
        failed = 0

        for index, item in enumerate(files, 1):
            original_name = item.get("FileName", "")
            begin_time = item.get("BeginTime", "")
            end_time = item.get("EndTime", "")

            # Имя строим по времени начала записи
            try:
                dt = datetime.strptime(
                    begin_time,
                    "%Y-%m-%d %H:%M:%S"
                )
                base_name = dt.strftime("%Y%m%d_%H%M%S")
            except ValueError:
                base_name = safe_filename(
                    original_name.split("/")[-1]
                )

            # Добавляем номер, чтобы избежать совпадений
            base_name = f"{base_name}_{index:04d}"

            h265_path = period_dir / f"{base_name}.h265"
            mp4_path = period_dir / f"{base_name}.mp4"

            print(
                f"\n[{index}/{len(files)}] "
                f"{begin_time} — {end_time}"
            )

            # Не скачиваем повторно уже существующий файл
            if h265_path.exists() and h265_path.stat().st_size > 0:
                print("  H.265 уже существует, пропускаю скачивание.")
            else:
                try:
                    cam.download_file(
                        item["BeginTime"],
                        item["EndTime"],
                        item["FileName"],
                        str(h265_path)
                    )

                    if not h265_path.exists() or h265_path.stat().st_size == 0:
                        raise RuntimeError("Получен пустой файл")

                    print(
                        f"  Скачано: "
                        f"{h265_path.stat().st_size:,} байт"
                    )

                except Exception as error:
                    print(f"  Ошибка скачивания: {error}")
                    failed += 1
                    continue

            downloaded += 1

            # Создаём MP4, если его ещё нет
            if not mp4_path.exists():
                make_mp4(h265_path, mp4_path)
            else:
                print("  MP4 уже существует.")

        print("\n========== РЕЗУЛЬТАТ ==========")
        print(f"Найдено записей: {len(files)}")
        print(f"Скачано или уже имеется: {downloaded}")
        print(f"Ошибок скачивания: {failed}")
        print(f"Папка: {period_dir}")

    except Exception as error:
        print(f"\nОшибка: {error}")

    finally:
        if cam is not None:
            try:
                cam.close()
            except Exception:
                pass

        print("\nРабота завершена.")


if __name__ == "__main__":
    main()
