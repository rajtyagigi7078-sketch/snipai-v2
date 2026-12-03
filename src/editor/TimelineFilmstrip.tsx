import { useEffect, useState } from "react";
import type { TimeRange } from "./editorModel";

const filmstripCache = new Map<string, string[]>();

export default function TimelineFilmstrip({ src, duration, range }: { src: string; duration: number; range: TimeRange }) {
  const [tiles, setTiles] = useState<string[]>([]);

  useEffect(() => {
    const key = JSON.stringify([src, duration]);
    const cached = filmstripCache.get(key);
    setTiles(cached ?? []);
    if (cached) return;
    const video = document.createElement("video");
    video.preload = "auto";
    video.muted = true;
    video.playsInline = true;
    const canvas = document.createElement("canvas");
    canvas.width = 112;
    canvas.height = 64;
    const context = canvas.getContext("2d");
    if (!context) return;
    const frames: string[] = [];
    let timeout: number | undefined;
    let released = false;
    const sample = () => {
      const length = Math.min(duration, video.duration);
      if (!Number.isFinite(length) || length <= 0) return;
      const count = length > 900 ? 4 : 6;
      if (frames.length < count) video.currentTime = (frames.length + .35) * length / count;
      else {
        if (filmstripCache.size >= 24) {
          const oldest = filmstripCache.keys().next().value;
          if (oldest !== undefined) filmstripCache.delete(oldest);
        }
        filmstripCache.set(key, frames.slice());
        release();
      }
    };
    const capture = () => {
      if (!video.videoWidth || !video.videoHeight) return;
      try {
        const scale = Math.max(canvas.width / video.videoWidth, canvas.height / video.videoHeight);
        const width = video.videoWidth * scale, height = video.videoHeight * scale;
        context.drawImage(video, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
        frames.push(canvas.toDataURL("image/jpeg", .68));
        setTiles(frames.slice());
        sample();
      } catch {
        release();
      }
    };
    const release = () => {
      if (released) return;
      released = true;
      window.clearTimeout(timeout);
      video.removeEventListener("loadedmetadata", sample);
      video.removeEventListener("seeked", capture);
      video.removeAttribute("src");
      video.load();
    };
    video.addEventListener("loadedmetadata", sample);
    video.addEventListener("seeked", capture);
    video.src = src;
    timeout = window.setTimeout(release, 9000);
    return release;
  }, [src, duration]);

  const start = range.start / duration, width = (range.end - range.start) / duration;
  if (!tiles.length || width <= 0) return null;
  return <span className="editor-filmstrip-window" aria-hidden="true">
    <span className="editor-filmstrip" style={{ left: `${-start / width * 100}%`, width: `${100 / width}%` }}>
      {tiles.map((tile, index) => <img key={index} src={tile} alt="" draggable={false} />)}
    </span>
  </span>;
}
