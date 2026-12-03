import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import type { TimeRange } from "./editorModel";
import TimelineFilmstrip from "./TimelineFilmstrip";
import TimelineWaveform, { type TrackAudio } from "./TimelineWaveform";
import "./EditorTimeline.css";

export type TimelineTrack = {
  id: string;
  name: string;
  kind: "video" | "audio" | "text" | "logo" | "pip" | "captions";
  range: TimeRange;
  maxLength?: number;
  availableBefore?: number;
  canMove?: boolean;
  audio?: TrackAudio;
  onSelect?: () => void;
  onChange?: (range: TimeRange, edge: "start" | "end" | "move") => void;
  segments?: Array<TimeRange & { id: string; text: string; onSelect: () => void }>;
};

const bound = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;

export default function EditorTimeline({ duration, time, tracks, selected, disabled, onSeek, label = "Clip timeline", actions, videoSrc, boundaries }: {
  duration: number;
  time: number;
  tracks: TimelineTrack[];
  selected: string;
  disabled: boolean;
  onSeek: (time: number) => void;
  label?: string;
  actions?: ReactNode;
  videoSrc?: string;
  boundaries?: number[];
}) {
  const drag = useRef<{ x: number; width: number; track: TimelineTrack; edge: "start" | "end" | "move" } | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    const view = viewport.current;
    const lane = view?.querySelector(".editor-ruler-track");
    if (!view || !lane || !duration || drag.current) return;
    const bounds = view.getBoundingClientRect();
    const ruler = lane.getBoundingClientRect();
    const x = ruler.left + bound(time / duration, 0, 1) * ruler.width;
    if (x > bounds.right - 12 || x < bounds.left) view.scrollLeft += x - bounds.left - view.clientWidth / 2;
  }, [time, duration, zoom]);
  if (!(duration > 0)) return null;
  const percent = (value: number) => `${bound(value / duration * 100, 0, 100)}%`;
  function begin(event: PointerEvent<HTMLButtonElement>, track: TimelineTrack, edge: "start" | "end" | "move") {
    track.onSelect?.();
    const lane = event.currentTarget.closest(".editor-track-lane");
    if (!lane || !track.onChange || disabled) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, width: lane.getBoundingClientRect().width, track, edge };
  }
  function change(track: TimelineTrack, range: TimeRange, edge: "start" | "end" | "move", delta: number) {
    const minimum = Math.min(.25, duration, track.maxLength ?? duration);
    const maximum = track.maxLength ?? duration;
    const length = range.end - range.start;
    if (edge === "move") {
      const start = bound(range.start + delta, 0, duration - length);
      track.onChange?.({ start, end: start + length }, edge);
    } else if (edge === "start") {
      const earliest = track.availableBefore == null ? range.end - maximum : range.start - track.availableBefore;
      track.onChange?.({ start: bound(range.start + delta, Math.max(0, earliest), range.end - minimum), end: range.end }, edge);
    } else {
      track.onChange?.({ start: range.start, end: bound(range.end + delta, range.start + minimum, Math.min(duration, range.start + maximum)) }, edge);
    }
  }
  function move(event: PointerEvent<HTMLButtonElement>) {
    const active = drag.current;
    if (!active || !event.currentTarget.hasPointerCapture(event.pointerId) || !active.width) return;
    change(active.track, active.track.range, active.edge, (event.clientX - active.x) / active.width * duration);
  }
  return <section className="editor-timeline" aria-label={label}>
    <div className="editor-timeline-heading"><strong>Timeline</strong><div className="editor-timeline-actions">{actions}<label>Zoom <select aria-label="Timeline zoom" value={zoom} onChange={event => setZoom(Number(event.target.value))}>{[1, 2, 4, 8, 16, 32, 64].map(value => <option key={value} value={value}>{value}×</option>)}</select></label></div><span>{clock(time)} / {clock(duration)}</span></div>
    <div ref={viewport} className="editor-timeline-viewport"><div className="editor-timeline-sheet" style={{ width: `${zoom * 100}%` }}>
    <div className="editor-ruler">
      <span aria-hidden="true">Time</span>
      <div className="editor-ruler-track">
        <div aria-hidden="true">{Array.from({ length: 6 }, (_, i) => <span key={i}>{clock(duration * i / 5)}</span>)}</div>
        {boundaries?.slice(1).map((seconds, index) => <span key={seconds} className="live-timeline-marker"
          title={`Moment ${index + 2} · ${clock(seconds)}`} style={{ left: `${100 * seconds / duration}%` }} />)}
        <input type="range" min={0} max={duration} step=".02" value={bound(time, 0, duration)} onChange={event => onSeek(Number(event.target.value))} aria-label="Timeline playhead" disabled={disabled} />
      </div>
    </div>
    <div className="editor-timeline-rows">
      {tracks.map(track => <div className={`editor-track${track.kind === "video" ? " editor-track-video" : ""}`} key={track.id}>
        <button type="button" className="editor-track-name" onClick={track.onSelect} disabled={disabled || !track.onSelect} title={track.name}>{track.name}</button>
        <div className="editor-track-lane" onPointerDown={event => {
          if (disabled || event.target !== event.currentTarget || event.button !== 0) return;
          const rect = event.currentTarget.getBoundingClientRect();
          onSeek(bound((event.clientX - rect.left) / rect.width * duration, 0, duration));
        }}>
          {track.segments ? track.segments.length ? track.segments.map(segment => <button type="button" key={segment.id} disabled={disabled}
            title={segment.text} aria-label={`Edit transcript at ${clock(segment.start)} · ${segment.text}`}
            className={`editor-transcript-block${time >= segment.start && time < segment.end ? " is-current" : ""}`}
            style={{ left: percent(segment.start), width: percent(segment.end - segment.start) }}
            onClick={() => { onSeek(segment.start); segment.onSelect(); }}>{segment.text}</button>) : <span className="editor-transcript-empty">No timed speech available</span> :
          <div className={`editor-track-block track-${track.kind}${track.id === selected ? " is-selected" : ""}`} style={{ left: percent(track.range.start), width: percent(track.range.end - track.range.start) }}>
            {track.kind === "video" && videoSrc && <TimelineFilmstrip src={videoSrc} duration={duration} range={track.range} />}
            {track.audio && <TimelineWaveform audio={track.audio} range={track.range} isSource={track.kind === "video"} disabled={disabled} />}
            <button type="button" className="editor-track-body" disabled={disabled} onClick={track.onSelect}
              onPointerDown={track.canMove ? event => begin(event, track, "move") : undefined}
              onPointerMove={track.canMove ? move : undefined} onLostPointerCapture={() => { drag.current = null; }}>
              {track.name}
            </button>
            {track.onChange && (["start", "end"] as const).map(edge => <button type="button" key={edge} className={`editor-track-handle trim-${edge}`}
              aria-label={`Trim ${track.name} ${edge}`} disabled={disabled}
              onPointerDown={event => begin(event, track, edge)} onPointerMove={move}
              onLostPointerCapture={() => { drag.current = null; }}
              onKeyDown={event => {
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                event.preventDefault();
                change(track, track.range, edge, (event.key === "ArrowLeft" ? -1 : 1) * (event.shiftKey ? 1 : .1));
              }} />)}
          </div>}
        </div>
      </div>)}
    </div>
    <div className="editor-timeline-playhead-plane" aria-hidden="true"><span className="editor-track-playhead" style={{ left: percent(time) }} /></div>
    </div></div>
  </section>;
}
