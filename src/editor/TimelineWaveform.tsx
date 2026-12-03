import { useEffect, useRef, useState } from "react";
import { invoke } from "../lib/desktop";
import type { TimeRange } from "./editorModel";

export type TrackAudio = { path: string; offset?: number; volume?: number };
type Peaks = { peaks: number[]; secondsPerPeak: number };

export default function TimelineWaveform({ audio, range, isSource, disabled }: {
  audio: TrackAudio;
  range: TimeRange;
  isSource: boolean;
  disabled: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [result, setResult] = useState<(Peaks & { path: string }) | null>(null);
  const path = audio.path;
  const data = result?.path === path ? result : null;

  useEffect(() => {
    if (disabled) return;
    let active = true;
    const requestId = crypto.randomUUID();
    void invoke<Peaks | null>("read_timeline_waveform", { path, requestId }).then(peaks => {
      if (active) setResult(peaks?.peaks.length ? { ...peaks, path } : null);
    }).catch(() => {});
    return () => {
      active = false;
      void invoke("cancel_timeline_waveform", { requestId }).catch(() => {});
    };
  }, [path, disabled]);

  const start = isSource ? range.start : audio.offset ?? 0;
  const length = range.end - range.start;
  const gain = (audio.volume ?? 100) / 100;
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !data) return;
    const { width, height } = canvas;
    ctx.clearRect(0, 0, width, height);
    ctx.beginPath();
    ctx.strokeStyle = "#94e7fa";
    ctx.lineWidth = 1.5;
    for (let x = 0; x < width; x++) {
      const bin = (start + x / (width - 1) * length) / data.secondsPerPeak;
      const lo = Math.floor(bin);
      const blend = bin - lo;
      const level = (data.peaks[lo] ?? 0) * (1 - blend) + (data.peaks[lo + 1] ?? 0) * blend;
      const y = height - 2 - Math.sqrt(Math.max(0, level * gain)) * (height - 4);
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }, [data, start, length, gain]);

  return data && length > 0 ? <canvas ref={ref} width={512} height={24}
    className="editor-audio-waveform" role="img" aria-label="Audio level waveform" /> : null;
}
