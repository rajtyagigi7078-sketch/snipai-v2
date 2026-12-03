"""Capture bounded windows from a live HLS DVR using chat timestamps."""
import argparse
from collections import defaultdict, deque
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


def historical_highlights(chat, video, audio, duration, excluded):
    edge = common_live_edge(video, audio)
    if edge is None:
        return []
    earliest = max(video[0][0], audio[0][0])
    rates = {key: len(users) for key, users in chat.items()}
    candidates = []
    for key, rate in rates.items():
        baseline = sum(rates.get(key + offset, 0) for offset in range(-6, 7)
                       if abs(offset) > 1) / 10
        if rate < max(3, baseline * 1.6 + 1):
            continue
        peak = key * 10 + 5
        end = min(edge, max(earliest + duration, peak + duration / 3))
        start = end - duration
        if not start <= peak < end or start < earliest or any(start < b and end > a for a, b in excluded):
            continue
        if window(video, start, end) and window(audio, start, end):
            candidates.append((rate / (1 + baseline), end))
    return [end for _, end in sorted(candidates, reverse=True)]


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
                    notify("Reconnecting live chat")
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
                notify("Live chat unavailable")


        has_chat = "live_chat" in info.get("subtitles", {})
        if has_chat and not args.check:
            threading.Thread(target=collect_chat, daemon=True).start()
        if args.check:
            notify("DVR check passed", chatAvailable=has_chat, dvrSeconds=round(sum(row[1] for row in available)))
            return

        started = time.time()
        if not has_chat:
            raise ValueError("Live chat unavailable: YouTube did not expose chat for this stream.")
        notify("Scanning available chat for DVR highlights")
        chat = defaultdict(set)
        next_sample = started
        saved = []
        rejected = []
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
                                for stamp, user in messages(json.loads(line)):
                                    chat[int(stamp // 10)].add(user)
                            except (ValueError, TypeError):
                                continue
                    break
            if now >= next_status and not requested:
                elapsed = int(now - started)
                state = chat_connection["state"]
                if not has_chat or state == "unavailable":
                    message = "Chat disconnected · checking available highlights"
                elif state == "reconnecting":
                    message = "Reconnecting chat"
                else:
                    message = "Waiting for distinct chat highlights"
                notify(f"{message} · {elapsed // 60}:{elapsed % 60:02} elapsed", count=count)
                next_status = now + 15
            if not requested and now >= next_sample:
                next_sample = now + 5
                try:
                    video_rows, audio_rows = read(video), read(audio)
                    earliest = max(video_rows[0][0], audio_rows[0][0])
                    chat = defaultdict(set, ((key, users) for key, users in chat.items() if key * 10 + 10 >= earliest))
                    candidates = historical_highlights(chat, video_rows, audio_rows, args.seconds, saved + rejected)
                    if candidates:
                        requested.append((candidates[0], "chat", time.monotonic()))
                    elif chat_connection["state"] == "unavailable":
                        notify("Live chat disconnected. No further complete chat highlights are available.", count=count)
                        break
                except (IndexError, OSError, ValueError):
                    pass
            if manual.exists():
                manual.unlink(missing_ok=True)
                if not any(kind == "manual" for _, kind, _ in requested):
                    requested.append((now, "manual", time.monotonic()))
            if requested:
                peak, kind, queued_at = requested[0]
                end = peak
                start = end - args.seconds
                if now >= end:
                    try:
                        video_rows, audio_rows = read(video), read(audio)
                        if kind == "manual":
                            selected = latest_complete_window(video_rows, audio_rows, peak, max((b for _, b in saved), default=0), args.seconds)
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
                            ffprobe = Path(args.ffmpeg).with_name("ffprobe" + Path(args.ffmpeg).suffix)
                            probe = subprocess.run([str(ffprobe), "-v", "error", "-show_entries",
                                                    "format=duration:stream=codec_type", "-of", "json", str(partial)],
                                                   check=True, timeout=15, capture_output=True)
                            media = json.loads(probe.stdout)
                            if (abs(float(media["format"]["duration"]) - args.seconds) > .25
                                    or {stream["codec_type"] for stream in media["streams"]} != {"video", "audio"}):
                                raise ValueError("Incomplete audio or video in the DVR window.")
                            partial.replace(output)
                            count += 1
                            saved.append((start, end))
                            requested.popleft()
                            misses = 0
                            notify("Moment ready", count=count, file=output.name, capturedFrom=kind)
                        elif time.monotonic() - queued_at > (12 if kind == "manual" else 30):
                            requested.popleft()
                            rejected.append((start, end))
                            if kind == "manual":
                                notify("No complete recent window yet. Wait for more footage, then use Save moment.", count=count)
                            else:
                                notify("Chat moment left the playable DVR range. Looking for another highlight.", count=count)
                    except Exception as error:
                        misses += 1
                        if misses >= 2:
                            requested.popleft()
                            rejected.append((start, end))
                            misses = 0
                            notify("Could not fetch that DVR window. Waiting for another moment.", count=count)
                            print(type(error).__name__, flush=True)
                            try:
                                _, video, audio = load_formats()
                            except Exception:
                                notify("DVR connection ended", count=count)
                                break
            time.sleep(1)
        if count == 0 and not stop.exists():
            raise ValueError("No chat highlights found: No distinct, complete DVR window matched the available chat.")
        notify("Capture finished" if stop.exists() or count >= args.count else "Capture ended before the requested count", count=count)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for param in ("url", "folder", "node", "ffmpeg"):
        parser.add_argument("--" + param, required=True)
    parser.add_argument("--count", type=int, choices=range(1, 11), default=5)
    parser.add_argument("--seconds", type=int, choices=[30, 60], default=60)
    parser.add_argument("--check", action="store_true")
    try:
        run(parser.parse_args())
    except Exception as error:
        notify("Capture unavailable", error=str(error))
        raise SystemExit(1)
