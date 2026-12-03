"""Capture bounded windows from a live HLS DVR using chat timestamps."""
import argparse
from collections import deque
from datetime import datetime
import json
from pathlib import Path
import subprocess
import threading
import time
from urllib.parse import urljoin, urlsplit

import yt_dlp


def notify(stage, **details):
    print("SNIP_LIVE:" + json.dumps({"stage": stage, **details}), flush=True)


def segments(text, manifest):
    clock = duration = None
    group = 0
    result = []
    for line in text.splitlines():
        if line.startswith(("#EXT-X-KEY:", "#EXT-X-MAP:", "#EXT-X-BYTERANGE:")):
            raise ValueError("This DVR playlist requires an unsupported media format.")
        if line.startswith("#EXT-X-PROGRAM-DATE-TIME:"):
            clock = datetime.fromisoformat(line.split(":", 1)[1].replace("Z", "+00:00")).timestamp()
        elif line == "#EXT-X-DISCONTINUITY":
            group += 1
            # Keep the playlist wall clock while preventing a capture from crossing the reset.
        elif line.startswith("#EXTINF:"):
            duration = float(line.split(":", 1)[1].split(",", 1)[0])
        elif line and not line.startswith("#") and duration is not None:
            url = urljoin(manifest, line)
            if urlsplit(url).scheme != "https":
                raise ValueError("The DVR returned an unsupported segment URL.")
            if clock is not None:
                result.append((clock, duration, group, url))
                clock += duration
            duration = None
    return result


def common_live_edge(video, audio):
    if not video or not audio:
        return None
    return min(video[-1][0] + video[-1][1], audio[-1][0] + audio[-1][1])


def window(items, start, end):
    selected = [row for row in items if row[0] < end and row[0] + row[1] > start]
    if (not selected or selected[0][0] > start + .05
            or selected[-1][0] + selected[-1][1] < end - .05
            or len({row[2] for row in selected}) != 1
            or any(abs(first[0] + first[1] - second[0]) > .12
                   for first, second in zip(selected, selected[1:]))):
        return []
    return selected


def latest_complete_window(video, audio, maximum_end, minimum_start, duration):
    edge = common_live_edge(video, audio)
    if edge is None:
        return None
    edge = min(edge, maximum_end)
    edges = {edge}
    for rows in (video, audio):
        edges.update(start + span for start, span, _, _ in rows if edge - 120 <= start + span <= edge)
    for end in sorted(edges, reverse=True):
        start = end - duration
        if start < minimum_start:
            break
        v, a = window(video, start, end), window(audio, start, end)
        if v and a:
            return start, end, v, a
    return None


def playlist(filename, items):
    lines = ["#EXTM3U", "#EXT-X-VERSION:3", f"#EXT-X-TARGETDURATION:{int(max(row[1] for row in items)) + 1}"]
    for _, duration, _, url in items:
        lines.extend((f"#EXTINF:{duration:.6f},", url))
    filename.write_text("\n".join([*lines, "#EXT-X-ENDLIST", ""]), encoding="utf-8")


def messages(value):
    if isinstance(value, dict):
        renderer = value.get("liveChatTextMessageRenderer")
        if renderer and renderer.get("authorExternalChannelId") and renderer.get("timestampUsec"):
            timestamp = int(renderer["timestampUsec"]) / 1e6
            yield timestamp, renderer["authorExternalChannelId"]
        for child in value.values():
            yield from messages(child)
    elif isinstance(value, list):
        for child in value:
            yield from messages(child)


def score_chat_window(recent, latest, baseline):
    current = [stamp for stamp, _ in recent if stamp >= latest - 15]
    rate = len({user for stamp, user in recent if stamp >= latest - 15})
    average = sum(baseline) / max(1, len(baseline))
    if rate >= max(3, average * 1.6 + 1):
        return sorted(current)[len(current) // 2], rate
    return None, rate


def run(args):
    folder = Path(args.folder)
    stop = folder / "stop"
    manual = folder / "save-moment"
    chat_connection = {"state": "waiting"}
    opts = {"quiet": True, "noprogress": True, "no_warnings": True, "socket_timeout": 10, "retries": 1,
            "noplaylist": True, "js_runtimes": {"node": {"path": args.node}}}
    notify("Checking live stream and DVR")
    with yt_dlp.YoutubeDL(opts) as ydl:
        def load_formats():
            info = ydl.extract_info(args.url, download=False)
            if info.get("live_status") != "is_live":
                raise ValueError("This link is not currently live. Use regular import for a replay.")
            formats = [fmt for fmt in info["formats"] if fmt["protocol"].startswith("m3u8")]
            videos = [fmt for fmt in formats if fmt.get("height") and fmt["height"] <= 720 and fmt.get("vcodec", "").startswith("avc")]
            audios = [fmt for fmt in formats if fmt.get("vcodec") == "none" and fmt.get("acodec") != "none"]
            if not videos or not audios:
                raise ValueError("This live stream does not expose a compatible timestamped DVR feed.")
            return info, videos[-1]["url"], audios[-1]["url"]

        def read(url):
            with ydl.urlopen(url) as response:
                return segments(response.read().decode("utf-8"), url)

        info, video, audio = load_formats()
        available = read(video)
        if not available or not read(audio):
            raise ValueError("DVR timestamps are unavailable. Exact live capture cannot start.")
        notify("DVR ready", title=info.get("title"))

        def collect_chat():
            for attempt in range(4):
                if stop.exists():
                    return
                chat_connection["state"] = "connecting" if attempt == 0 else "reconnecting"
                if attempt:
                    notify("Reconnecting live chat. Save moment is available.")
                    time.sleep(min(12, 2 ** attempt))
                    if stop.exists():
                        return
                try:
                    with yt_dlp.YoutubeDL({**opts, "skip_download": True, "writesubtitles": True,
                                           "subtitleslangs": ["live_chat"], "outtmpl": str(folder / f"chat-{attempt}")}) as downloader:
                        downloader.download([args.url])
                except Exception:
                    continue
            chat_connection["state"] = "unavailable"
            if not stop.exists():
                notify("Live chat unavailable. Use Save moment to continue.")


        has_chat = "live_chat" in info.get("subtitles", {})
        if has_chat and not args.check:
            threading.Thread(target=collect_chat, daemon=True).start()
        if args.check:
            notify("DVR check passed", chatAvailable=has_chat, dvrSeconds=round(sum(row[1] for row in available)))
            return

        started = time.time()
        notify("Watching live chat" if has_chat else "Chat unavailable. Use Save moment.")
        recent = deque()
        baseline = deque(maxlen=12)
        next_sample = started
        chat_watermark = 0
        last_end = 0
        read_offsets = {}
        next_status = started + 15
        requested = deque()
        count = 0
        misses = 0
        while not stop.exists() and count < args.count and time.time() - started < 1800:
            now = time.time()
            for attempt in range(4):
                for candidate in (folder / f"chat-{attempt}.live_chat.json.part", folder / f"chat-{attempt}.live_chat.json"):
                    if not candidate.exists():
                        continue
                    with candidate.open("rb") as stream:
                        stream.seek(read_offsets.get(attempt, 0))
                        while line := stream.readline():
                            if not line.endswith(b"\n"):
                                break
                            read_offsets[attempt] = stream.tell()
                            try:
                                recent.extend((t, user) for t, user in messages(json.loads(line)) if t > started - 60)
                            except (ValueError, TypeError):
                                continue
                    break
            latest = max((stamp for stamp, _ in recent), default=0)
            recent = deque(dict.fromkeys((stamp, user) for stamp, user in recent if stamp >= latest - 35))
            if now >= next_status and not requested:
                elapsed = int(now - started)
                state = chat_connection["state"]
                if not has_chat or state == "unavailable":
                    message = "Chat unavailable · Use Save moment"
                elif state == "reconnecting" and now - latest > 60:
                    message = "Reconnecting chat · Use Save moment anytime"
                elif latest and now - latest <= 60:
                    message = "Watching chat for a new moment"
                else:
                    message = "Waiting for recent chat · Use Save moment anytime"
                notify(f"{message} · {elapsed // 60}:{elapsed % 60:02} elapsed", count=count)
                next_status = now + 15
            if recent and now >= next_sample and latest > chat_watermark:
                peak, rate = score_chat_window(recent, latest, baseline)
                if peak is not None and peak > last_end and not requested:
                    requested.append((peak, "chat", time.monotonic()))
                baseline.append(rate)
                chat_watermark = latest
                next_sample = now + 5
            if manual.exists():
                manual.unlink(missing_ok=True)
                if not any(kind == "manual" for _, kind, _ in requested):
                    requested.append((now, "manual", time.monotonic()))
            if requested:
                peak, kind, queued_at = requested[0]
                end = peak + (args.seconds / 3 if kind == "chat" else 0)
                start = end - args.seconds
                if kind == "chat" and start < last_end:
                    requested.popleft()
                    continue
                if now >= end:
                    try:
                        video_rows, audio_rows = read(video), read(audio)
                        if kind == "manual":
                            selected = latest_complete_window(video_rows, audio_rows, peak, last_end, args.seconds)
                            if selected:
                                start, end, v, a = selected
                            else:
                                v, a = [], []
                        else:
                            v = window(video_rows, start, end)
                            a = window(audio_rows, start, end)
                        if v and a:
                            notify("Fetching selected DVR window", count=count)
                            vlist, alist = folder / "video.m3u8", folder / "audio.m3u8"
                            playlist(vlist, v)
                            playlist(alist, a)
                            output = folder / f"capture-{count + 1:02}.mp4"
                            partial = output.with_suffix(".partial.mp4")
                            command = [args.ffmpeg, "-v", "error", "-nostdin", "-y"]
                            for rows, local in ((v, vlist), (a, alist)):
                                command.extend(["-protocol_whitelist", "file,http,https,tcp,tls", "-allowed_extensions", "ALL",
                                                "-ss", f"{max(0, start - rows[0][0]):.6f}", "-i", str(local)])
                            subprocess.run([*command, "-map", "0:v:0", "-map", "1:a:0", "-t", str(args.seconds),
                                            "-vf", "fps=30,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast",
                                            "-c:a", "aac", "-movflags", "+faststart", str(partial)],
                                           check=True, timeout=75, capture_output=True)
                            partial.replace(output)
                            count += 1
                            last_end = end
                            requested.popleft()
                            misses = 0
                            notify("Moment ready", count=count, file=output.name, capturedFrom=kind)
                        elif time.monotonic() - queued_at > (12 if kind == "manual" else 30):
                            requested.popleft()
                            if kind == "manual":
                                notify("No complete recent window yet. Wait for more footage, then use Save moment.", count=count)
                            else:
                                notify("Chat moment is outside the playable DVR range. Use Save moment for recent footage.", count=count)
                    except Exception as error:
                        misses += 1
                        if misses >= 2:
                            requested.popleft()
                            misses = 0
                            notify("Could not fetch that DVR window. Waiting for another moment.", count=count)
                            print(type(error).__name__, flush=True)
                            try:
                                _, video, audio = load_formats()
                            except Exception:
                                notify("DVR connection ended", count=count)
                                break
            time.sleep(1)
        notify("Capture finished" if stop.exists() or count >= args.count else "Capture window ended", count=count)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for param in ("url", "folder", "node", "ffmpeg"):
        parser.add_argument("--" + param, required=True)
    parser.add_argument("--count", type=int, choices=[1, 5, 10], default=5)
    parser.add_argument("--seconds", type=int, choices=[30, 60], default=30)
    parser.add_argument("--check", action="store_true")
    try:
        run(parser.parse_args())
    except Exception as error:
        notify("Capture unavailable", error=str(error))
        raise SystemExit(1)
