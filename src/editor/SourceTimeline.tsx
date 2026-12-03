import { useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import { createPortal } from "react-dom";
import EditorTimeline, { type TimelineTrack } from "./EditorTimeline";
import PipSourceCrop, { MAX_PIP_ZOOM } from "./PipSourceCrop";
import { ThinSlider } from "./EditorControls";
import SyncedLayerMedia from "./SyncedLayerMedia";
import { convertFileSrc, invoke, open } from "../lib/desktop";
import type { AudioLayer, PipLayer, PipShape, TimeRange } from "./editorModel";

export type SourceLayers = { audio?: AudioLayer[]; sourceVolume?: number; pip?: PipLayer; overlay?: PipLayer };
export type SourceLayerTool = "audio" | "overlay" | "pip";

export default function SourceTimeline({ children, path, duration, boundaries, trim, onMetadata, onTrim, layers, onLayers, disabled, splitEnabled, tool, setTool, controlsHost, timelineHost }: {
  children: ReactNode;
  path: string;
  duration: number;
  boundaries?: number[];
  trim: TimeRange;
  onMetadata: (duration: number) => void;
  onTrim: (range: TimeRange) => void;
  layers: SourceLayers;
  onLayers: (next: SourceLayers) => void;
  disabled: boolean;
  splitEnabled: boolean;
  tool: SourceLayerTool | null;
  setTool: (tool: SourceLayerTool) => void;
  controlsHost: HTMLDivElement | null;
  timelineHost: HTMLDivElement | null;
}) {
  const master = useRef<HTMLVideoElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; position: PipLayer["position"]; scale: number; mode: "move" | "resize" | "split" } | null>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [picking, setPicking] = useState(false);
  const [choosingPipCrop, setChoosingPipCrop] = useState(false);
  const audio = layers.audio ?? [];
  const slot = tool === "overlay" ? "overlay" : "pip";
  const pip = layers[slot];
  const selectingPip = choosingPipCrop && tool === "pip" && pip && !disabled;
  function updatePip(next: Partial<PipLayer>, key: "overlay" | "pip" = slot) {
    const layer = layers[key];
    if (layer) onLayers({ ...layers, [key]: { ...layer, ...next } });
  }
  function seek(seconds: number) {
    if (!master.current || !duration) return;
    const next = Math.max(0, Math.min(seconds, duration));
    master.current.currentTime = next;
    setTime(next);
  }
  function finishPipCrop() {
    setChoosingPipCrop(false);
    if (layers.pip && (time < layers.pip.start || time >= layers.pip.end)) seek(layers.pip.start);
  }
  function sync(event: SyntheticEvent<HTMLDivElement>) {
    const video = event.target;
    if (!(video instanceof HTMLVideoElement) || video.closest(".source-overlay-preview")) return;
    const changedPlayer = master.current !== video;
    master.current = video;
    if (event.type === "loadedmetadata") {
      video.volume = (layers.sourceVolume ?? 100) / 100;
      if (Number.isFinite(video.duration)) onMetadata(video.duration);
      if (changedPlayer && time > 0 && Number.isFinite(video.duration)) video.currentTime = Math.min(time, video.duration);
    }
    setTime(video.currentTime);
    setPlaying(!video.paused && !video.ended);
  }
  function addPip(src: string, mediaDuration: number, shape: PipShape, original: boolean) {
    const start = original ? trim.start : Math.max(trim.start, Math.min(time, trim.end - Math.min(.25, mediaDuration)));
    const offset = original ? start : 0;
    const end = Math.min(trim.end, start + mediaDuration - offset);
    if (end <= start) throw new Error("The overlay does not fit in the selected source range.");
    const key = original ? "pip" : "overlay";
    onLayers({ ...layers, [key]: { src, start, end, duration: mediaDuration, offset, shape, scale: 34, split: 42, position: { x: original ? 78 : 25, y: 25 }, crop: { x: 50, y: 50 }, zoom: 1 } });
    setSelected(key);
    seek(start);
  }
  async function add(kind: "audio" | "overlay") {
    if (disabled || picking) return;
    setPicking(true); setError("");
    try {
      const isAudio = kind === "audio";
      const file = await open({ filters: [{ name: isAudio ? "Audio" : "Video overlay", extensions: isAudio ? ["mp3", "wav", "m4a", "aac", "flac", "ogg"] : ["mp4", "mov", "webm", "mkv", "m4v"] }] });
      if (typeof file !== "string") return;
      const info = await invoke<{ duration: number }>("probe_editor_layer", { path: file, kind: isAudio ? "audio" : "pip" });
      if (!isAudio) { addPip(file, info.duration, "square", false); return; }
      const start = Math.max(trim.start, Math.min(time, trim.end - Math.min(.25, info.duration)));
      const layer = { id: crypto.randomUUID(), src: file, offset: 0, duration: info.duration, volume: 65, start, end: Math.min(trim.end, start + info.duration) };
      if (layer.end <= start) throw new Error("The audio does not fit in the selected source range.");
      onLayers({ ...layers, audio: [...audio, layer] }); setSelected(layer.id); seek(start);
    } catch (reason) { setError(String(reason)); }
    finally { setPicking(false); }
  }
  const updateAudio = (id: string, value: Partial<AudioLayer>) => onLayers({ ...layers, audio: audio.map(layer => layer.id === id ? { ...layer, ...value } : layer) });
  const tracks: TimelineTrack[] = [
    { id: "source", name: "Source video", kind: "video", range: trim, audio: { path, volume: layers.sourceVolume }, onChange: onTrim },
    ...(["pip", "overlay"] as const).flatMap(key => {
      const layer = layers[key];
      return layer ? [{ id: key, name: key === "pip" ? "Picture in picture" : "Video overlay", kind: "pip" as const, range: layer,
        maxLength: layer.duration - layer.offset, availableBefore: layer.offset, canMove: key === "overlay",
        onSelect: () => { setTool(key); setSelected(key); },
        onChange: (range: TimeRange, edge: string) => updatePip({ ...range, offset: Math.max(0, layer.offset + (edge === "start" ? range.start - layer.start : 0)) }, key) }] : [];
    }),
    ...audio.map(layer => ({ id: layer.id, name: layer.src.split(/[\\/]/).pop() || "Audio", kind: "audio" as const, range: layer,
      audio: { path: layer.src, offset: layer.offset, volume: layer.volume },
      maxLength: layer.duration - layer.offset, availableBefore: layer.offset, canMove: true, onSelect: () => { setTool("audio"); setSelected(layer.id); },
      onChange: (range: TimeRange, edge: string) => updateAudio(layer.id, { ...range, offset: Math.max(0, layer.offset + (edge === "start" ? range.start - layer.start : 0)) }) })),
  ];
  return <>
    <div ref={stage} className="source-timeline-stage" onLoadedMetadataCapture={sync} onTimeUpdateCapture={sync} onPlayCapture={sync} onPauseCapture={sync} onSeekedCapture={sync} onEndedCapture={sync}>
      {children}
      {(["pip", "overlay"] as const).map(key => {
        const pip = layers[key];
        if (!pip || time < pip.start || time >= pip.end || splitEnabled || selectingPip) return null;
        const mask = pip.shape === "circle" ? "circle(50%)" : pip.shape === "diamond" ? "polygon(50% 0,100% 50%,50% 100%,0 50%)" : pip.shape === "rounded" ? "inset(0 round 16%)" : undefined;
        return <div key={key} className={`source-overlay-preview${pip.shape === "split" ? " split" : ""}`}
        style={pip.shape === "split" ? { height: `${pip.split}%` } : { left: `${pip.position.x}%`, top: `${pip.position.y}%`, width: `${pip.scale}%` }}
        onPointerDown={event => {
          const handle = event.target instanceof HTMLButtonElement;
          if (disabled || (pip.shape === "split" && !handle)) return;
          setTool(key); setSelected(key);
          drag.current = { x: event.clientX, y: event.clientY, position: pip.position, scale: pip.scale,
            mode: pip.shape === "split" ? "split" : handle ? "resize" : "move" };
          event.currentTarget.setPointerCapture(event.pointerId);
        }} onPointerMove={event => {
          const rect = stage.current?.getBoundingClientRect();
          if (!rect || !drag.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
          if (drag.current.mode === "split") { updatePip({ split: Math.max(15, Math.min(85, 100 * (event.clientY - rect.top) / rect.height)) }, key); return; }
          if (drag.current.mode === "resize") { updatePip({ scale: Math.max(15, Math.min(85, drag.current.scale + 200 * (event.clientX - drag.current.x) / rect.width)) }, key); return; }
          const limit = (value: number) => Math.max(0, Math.min(100, value));
          updatePip({ position: { x: limit(drag.current.position.x + 100 * (event.clientX - drag.current.x) / rect.width), y: limit(drag.current.position.y + 100 * (event.clientY - drag.current.y) / rect.height) } }, key);
        }} onLostPointerCapture={() => { drag.current = null; }}>
        <div className="source-overlay-mask" style={{ clipPath: mask }}><SyncedLayerMedia kind="video" layer={pip} master={master} playing={playing} time={time} volume={0}
          style={{ objectFit: "cover", objectPosition: `${pip.crop.x}% ${pip.crop.y}%`, transform: `scale(${pip.zoom ?? 1})`, transformOrigin: `${pip.crop.x}% ${pip.crop.y}%` }} />
        </div>
        <button type="button" className="source-overlay-handle" aria-label={pip.shape === "split" ? "Resize source split divider" : "Resize source overlay"}
          disabled={disabled} onKeyDown={event => {
            const direction = ["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : ["ArrowRight", "ArrowDown"].includes(event.key) ? 1 : 0;
            if (!direction) return;
            event.preventDefault();
            const next = Math.max(15, Math.min(85, (pip.shape === "split" ? pip.split : pip.scale) + direction));
            updatePip(pip.shape === "split" ? { split: next } : { scale: next }, key);
          }} />
      </div>; })}
      {selectingPip && <PipSourceCrop stage={stage} video={master} layer={pip}
        onChange={next => updatePip(next, "pip")} onDone={finishPipCrop} />}
    </div>
    {audio.map(layer => <SyncedLayerMedia key={layer.id} kind="audio" layer={layer} master={master} playing={playing} time={time} volume={layer.volume / 100} />)}
    {duration > 0 && timelineHost && createPortal(
      <EditorTimeline label="Source timeline" duration={duration} boundaries={boundaries} time={time} tracks={tracks} selected={selected} disabled={disabled} onSeek={seek} videoSrc={convertFileSrc(path)}
        actions={<>
          <button type="button" onClick={() => seek(time - 5)}>−5s</button>
          <button type="button" onClick={() => { const video = master.current; if (!video) return; if (video.paused) void video.play().catch(() => {}); else video.pause(); }}>{playing ? "Pause" : "Play"}</button>
          <button type="button" onClick={() => seek(time + 5)}>+5s</button>
        </>} />, timelineHost)}
    {controlsHost && tool && createPortal(
      <fieldset className="source-layer-tools" disabled={disabled || picking || !(duration > 0)}>
        {tool === "audio" ? <>
          <label>Original volume <ThinSlider label="Source original volume" min={0} max={100} value={layers.sourceVolume ?? 100} onChange={sourceVolume => {
            if (master.current) master.current.volume = sourceVolume / 100;
            onLayers({ ...layers, sourceVolume });
          }} /></label>
          <button type="button" onClick={() => void add("audio")} disabled={audio.length >= 8}>Import audio</button>
          {audio.map(layer => <div className="source-audio-row" key={layer.id}>
            <label>{layer.src.split(/[\\/]/).pop()} <ThinSlider label="Added audio volume" min={0} max={100} value={layer.volume} onChange={volume => updateAudio(layer.id, { volume })} /></label>
            <button type="button" onClick={() => onLayers({ ...layers, audio: audio.filter(item => item.id !== layer.id) })}>Remove audio</button>
          </div>)}
        </> : <>
          {tool === "overlay" ? <button type="button" onClick={() => void add("overlay")}>{pip ? "Replace overlay video" : "Import overlay video"}</button> :
            <button type="button" onClick={() => { setError(""); try { addPip(path, duration, "circle", true); } catch (reason) { setError(String(reason)); } }}>Use source video as PiP</button>}
          {pip && <>
            {tool === "pip" && <button type="button" aria-pressed={Boolean(selectingPip)} onClick={() => {
              if (selectingPip) finishPipCrop();
              else { master.current?.pause(); setChoosingPipCrop(true); }
            }}>{selectingPip ? "Done selecting source area" : "Select source area"}</button>}
            <label>Shape <select aria-label="Source overlay shape" value={pip.shape} onChange={event => updatePip({ shape: event.target.value as PipShape })}>
              <option value="square">Square</option><option value="circle">Circle</option><option value="rounded">Rounded</option><option value="diamond">Diamond</option>{slot === "pip" && <option value="split">Top/bottom split</option>}
            </select></label>
            {pip.shape === "split"
              ? <label>Top frame height <ThinSlider label="Top frame height" min={15} max={85} value={pip.split} onChange={split => updatePip({ split })} /></label>
              : <label>{tool === "pip" ? "PiP size" : "Overlay size"} <ThinSlider label={tool === "pip" ? "PiP size" : "Overlay size"}
                min={15} max={85} value={pip.scale} onChange={scale => updatePip({ scale })} /></label>}
            {(["x", "y"] as const).map(axis => {
              const label = axis === "x" ? "Crop horizontal" : "Crop vertical";
              return <label key={axis}>{label} <ThinSlider label={label} min={0} max={100} value={pip.crop[axis]} onChange={value => updatePip({ crop: { ...pip.crop, [axis]: value } })} /></label>;
            })}
            <label>Crop zoom <ThinSlider label="Crop zoom" min={1} max={tool === "pip" ? MAX_PIP_ZOOM : 5} step="any" value={pip.zoom ?? 1} onChange={zoom => updatePip({ zoom })} /></label>
            <button type="button" onClick={() => { if (tool === "pip") setChoosingPipCrop(false); onLayers({ ...layers, [slot]: undefined }); }}>Remove video layer</button>
          </>}
          {pip && splitEnabled && <small>Turn off the frame split to preview the video layer here.</small>}
        </>}
        {error && <span role="alert">{error}</span>}
      </fieldset>, controlsHost)}
  </>;
}
