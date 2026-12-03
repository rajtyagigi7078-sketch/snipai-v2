import { useEffect, useRef, type CSSProperties, type RefObject } from "react";
import { convertFileSrc } from "../lib/desktop";
import type { TimeRange } from "./editorModel";

export default function SyncedLayerMedia({ kind, layer, master, time, playing, volume, style }: {
  kind: "audio" | "video";
  layer: TimeRange & { src: string; offset: number };
  master: RefObject<HTMLVideoElement | null>;
  time: number;
  playing: boolean;
  volume: number;
  style?: CSSProperties;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const active = time >= layer.start && time < layer.end;
  useEffect(() => {
    const media = kind === "audio" ? audio.current : video.current;
    if (!media) return;
    media.volume = volume;
    const sync = () => {
      const now = master.current?.currentTime ?? time;
      if (now < layer.start || now >= layer.end) {
        media.pause();
        return;
      }
      const target = now - layer.start + layer.offset;
      if (Number.isFinite(media.duration) && (!playing || Math.abs(media.currentTime - target) > .22)) {
        media.currentTime = Math.min(target, media.duration);
      }
      if (playing && media.paused) void media.play().catch(() => {});
      if (!playing && !media.paused) media.pause();
    };
    sync();
    media.addEventListener("loadedmetadata", sync);
    return () => media.removeEventListener("loadedmetadata", sync);
  }, [kind, layer, master, playing, time, volume]);
  const src = convertFileSrc(layer.src);
  return kind === "audio"
    ? <audio ref={audio} src={src} preload="metadata" />
    : <video ref={video} src={src} muted playsInline preload="metadata" style={{ ...style, visibility: active ? "visible" : "hidden" }} />;
}
