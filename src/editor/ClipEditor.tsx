import { useEffect, useMemo, useRef, useState, type PointerEvent, type CSSProperties } from "react";
import { convertFileSrc, invoke, open } from "../lib/desktop";
import RecoveryPanel from '../RecoveryPanel';
import { DEFAULT_EDITOR_OVERLAYS, EDITOR_FONTS, type EditorOverlayState, type Position, type TimeRange } from "./editorModel";
import EditorTimeline, { type TimelineTrack } from "./EditorTimeline";
import { PostTemplateFrame } from "./PostTemplates";
import SyncedLayerMedia from "./SyncedLayerMedia";
import { ON_SCREEN_TEXT_THEMES, OnScreenTextPreview } from "./OnScreenTextPreview";
import { CAPSNIP_TYPOGRAPHY_THEMES, drawCapsnipCaption, loadCapsnipTypographyFonts, typographyTheme } from "./capsnipTypography";
import "./ClipEditor.css";
import {ColorPill,RulerSlider,SizeSlider} from "./EditorControls";
import {ChevronDown,LoaderCircle,Plus,Trash2} from "lucide-react";
import { isTypographyCaption, UPGRADE_LABEL } from "../lib/license";

type Word = { text: string; start: number; end: number };
type LineGroup = { id: string; words: Word[]; start: number; end: number };
type ClipData = { sourcePath: string; duration: number; width: number; height: number; words: Word[]; lineGroups?: LineGroup[]; settings?: EditorOverlayState; theme?: string; originalVideo?: { src: string; offset: number } };
type PreviewMedia = Pick<ClipData, "sourcePath" | "width" | "height">;
type Selection = "captions" | "logo" | string;
const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));
const layerName = (src: string) => src.split(/[\\/]/).pop() || "Audio";
function initialSettings(theme: string): EditorOverlayState {
  const typography = typographyTheme(theme);
  const standard = ON_SCREEN_TEXT_THEMES.find(item => item.id === theme);
  const sizes: Record<string, number> = { pop:64, 'bold-center':76, bounce:68, 'highlight-box':60, karaoke:62, minimal:48, podcast:52, typewriter:58, kinetic:64, punch:66, 'yellow-stack':72, 'violet-pill':64, 'dual-line':64, 'bold-karaoke':64, 'soft-lyric':48 };
  const position = { x: 50, y: typography ? 72 : ['minimal', 'soft-lyric'].includes(theme) ? 60 : 62 };
  return { ...structuredClone(DEFAULT_EDITOR_OVERLAYS), globalCaptionPosition: position, caption: { ...DEFAULT_EDITOR_OVERLAYS.caption, theme, position, color: typography?.baseColor ?? standard?.color ?? "#FFFFFF", accentColor: typography?.accent ?? standard?.accent ?? "#FFE500", fontSize: typography?.size ?? sizes[theme] ?? 72 } };
}

function groupsFor(words: Word[]): LineGroup[] {
  const groups: LineGroup[] = [];
  for (let i = 0; i < words.length; i += 5) {
    const group = words.slice(i, i + 5);
    groups.push({ id: String(i / 5), words: group, start: group[0].start, end: group[group.length - 1].end });
  }
  return groups;
}

export default function ClipEditor({ path, theme, onClose, onSaved, embedded = false, onDirtyChange, onBusyChange, typographyLocked = false, onUpgrade }: { path: string; theme: string; onClose: () => void; onSaved: (path: string) => void; embedded?: boolean; onDirtyChange?: (dirty: boolean) => void; onBusyChange?: (busy: boolean) => void; typographyLocked?: boolean; onUpgrade?: () => void }) {
  const [data, setData] = useState<ClipData | null>(null);
  const [mediaInfo, setMediaInfo] = useState({ width: 1, height: 1, duration: 0 });
  const [readySource, setReadySource] = useState("");
  const [previewError, setPreviewError] = useState(false);
  const [frameWidth, setFrameWidth] = useState(0);
  const [settings, setSettings] = useState<EditorOverlayState>(() => initialSettings(theme));
  const [tab, setTab] = useState<"captions" | "text" | "logo" | "transcript" | "audio">("captions");
  const [playing, setPlaying] = useState(false);
  const [transcriptDrafts, setTranscriptDrafts] = useState<Record<string,string>>({});
  const baseline = useRef("");
  const [saved, setSaved] = useState(false);
  const [selection, setSelection] = useState<Selection>("captions");
  const [scope, setScope] = useState<"all" | "line">("all");
  const [selectedLine, setSelectedLine] = useState("");
  const [time, setTime] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [postPreview, setPostPreview] = useState<(PreviewMedia & { clip: string }) | null>(null);
  const [postPreviewError, setPostPreviewError] = useState("");
  const usePostSource = Boolean(settings.postTemplate);
  const nativePreview = postPreview?.clip === path ? postPreview : null;
  const previewMedia = usePostSource ? nativePreview : data;
  const previewInput = previewMedia?.sourcePath;
  const [proxy, setProxy] = useState<{ input: string; output: string } | null>(null);
  const previewSource = previewInput
    ? proxy?.input === previewInput ? convertFileSrc(proxy.output) : undefined
    : error && !usePostSource ? convertFileSrc(path) : undefined;
  useEffect(() => {
    if (!previewInput) return;
    let active = true;
    const useSource = (output?: string) => { if (active) setProxy({ input: previewInput, output: output || previewInput }); };
    void invoke<string>("read_preview_proxy", { path: previewInput }).then(useSource, () => useSource());
    return () => { active = false; };
  }, [previewInput]);
  const previewWidth = previewMedia?.width ?? mediaInfo.width;
  const previewHeight = previewMedia?.height ?? mediaInfo.height;
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const captionCanvasRef = useRef<HTMLCanvasElement>(null);
  const [fontsReady, setFontsReady] = useState(false);
  const dragRef = useRef<{ selection: Selection; x: number; y: number; pos: Position } | null>(null);
  const restoringAppearance = useRef(false);
  const duration = data?.duration ?? mediaInfo.duration;
  const wholeClip = { start: 0, end: duration };
  const trim = settings.trim ?? wholeClip;
  const pip = settings.pip;
  const overlay = settings.overlay;
  const pipVisible = Boolean(pip && time >= pip.start && time < pip.end);
  const splitVisible = pipVisible && pip?.shape === "split";
  const cleanSource = data?.sourcePath;
  useEffect(() => {
    if (!cleanSource || !usePostSource) return;
    let active = true;
    setPostPreviewError("");
    void invoke<PreviewMedia>("read_post_template_source", { path }).then(source => {
      if (active) setPostPreview({ ...source, clip: path });
    }).catch(reason => {
      if (active) setPostPreviewError(String(reason));
    });
    return () => { active = false; };
  }, [cleanSource, path, usePostSource]);
  useEffect(() => {
    if (videoRef.current) videoRef.current.volume = (settings.sourceVolume ?? 100) / 100;
  }, [previewSource, settings.sourceVolume]);
  useEffect(() => { onBusyChange?.(saving); }, [saving]);
  useEffect(() => { if(data && baseline.current) { const dirty = baseline.current !== JSON.stringify({settings,words:data.words}); onDirtyChange?.(dirty); if(dirty)setSaved(false); } }, [settings,data]);

  useEffect(() => {
    if (restoringAppearance.current) { restoringAppearance.current = false; return; }
    const appearance = initialSettings(settings.caption.theme).caption;
    setSettings(current => ({ ...current, caption: { ...current.caption, color: appearance.color, accentColor: appearance.accentColor, fontSize: appearance.fontSize } }));
  }, [settings.caption.theme]);

  useEffect(() => {
    let alive = true;
    setData(null); setMediaInfo({width:1,height:1,duration:0}); setTime(0); setError(""); setTranscriptDrafts({}); baseline.current = "";
    void invoke<ClipData>("read_clip_editor", { path }).then(value => {
      if (!alive) return;
      const storedSettings = value.settings ?? initialSettings(value.theme ?? theme);
      const nextSettings = typographyLocked && isTypographyCaption(storedSettings.caption.theme)
        ? { ...storedSettings, caption: initialSettings("pop").caption }
        : storedSettings;
      baseline.current = JSON.stringify({ settings: nextSettings, words: value.words });
      setData(value);
      restoringAppearance.current = true;
      setSettings(nextSettings);
      onDirtyChange?.(false);
    }).catch(reason => { if (alive) setError(String(reason)); });
    return () => { alive = false; };
  }, [path]);
  useEffect(() => {
    if (typographyLocked && isTypographyCaption(settings.caption.theme)) {
      setSettings(current => ({ ...current, caption: initialSettings("pop").caption }));
    }
  }, [typographyLocked, settings.caption.theme]);
  useEffect(() => {
    const frame = canvasRef.current;
    if (!frame) return;
    const observer = new ResizeObserver(() => setFrameWidth(frame.getBoundingClientRect().width));
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);
  const lines = useMemo(() => data?.lineGroups ?? groupsFor(data?.words ?? []), [data]);
  const quality = useMemo(()=>{
    if(!data)return null;
    if(!data.words.length)return {hook:0,pacing:0,completeness:0,score:0,pace:0};
    const words=data.words,opening=words.slice(0,18).map(w=>w.text).join(' '),duration=Math.max(1,data.duration),pace=words.length/duration*60;
    const hook=/\?|why|how|secret|never|imagine|kya|kyun|kaise|dekho/i.test(opening)?8:5;
    const pacing=pace>=100&&pace<=190?8:pace>=70&&pace<=230?6:4;
    const completeness=/[.!?।]$/.test(words[words.length-1]?.text||'')?8:5;
    const score=Math.round((hook+pacing+completeness)/3*10)/10;
    return {hook,pacing,completeness,score,pace:Math.round(pace)};
  },[data]);
  const currentLine = lines.find(line => time >= line.start && time < line.end);
  const timelineLine = tab === "transcript" ? lines.find(item => item.id === selectedLine) : undefined;
  const line = currentLine;
  const captionPosition = line && settings.linePositions[line.id] || settings.globalCaptionPosition;
  const textStyle = ON_SCREEN_TEXT_THEMES.find(item => item.id === settings.caption.theme) ?? ON_SCREEN_TEXT_THEMES[0];
  const isTypography = settings.caption.theme.startsWith("capsnip:");
  useEffect(() => { void loadCapsnipTypographyFonts().then(() => setFontsReady(true)); }, []);
  // Paint typography independently from React's editor controls. Do not recreate
  // a full-resolution canvas or rerender every form field for every video frame.
  const playbackState = useRef({ data, settings, lines, isTypography, fontsReady });
  playbackState.current = { data, settings, lines, isTypography, fontsReady };
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !previewSource || !video.requestVideoFrameCallback) return;
    let callback = 0;
    let previousCaption = "";
    let previousClock = -1;
    const update: VideoFrameRequestCallback = (_now, { mediaTime }) => {
      const cue = playbackState.current.lines.find(item => mediaTime >= item.start && mediaTime < item.end);
      const visible = cue?.words.filter(word => word.start <= mediaTime).length ?? 0;
      const active = cue?.words.findIndex(word => mediaTime >= word.start && mediaTime < word.end) ?? -1;
      const caption = `${cue?.id ?? ""}:${visible}:${active}`;
      if (caption !== previousCaption || Math.abs(mediaTime - previousClock) >= 0.2) {
        previousCaption = caption;
        previousClock = mediaTime;
        setTime(mediaTime);
      }
      callback = video.requestVideoFrameCallback(update);
    };
    callback = video.requestVideoFrameCallback(update);
    return () => video.cancelVideoFrameCallback(callback);
  }, [previewSource]);
  useEffect(() => {
    if (!data || !isTypography || !fontsReady) return;
    let frame = 0, lastPaint = 0;
    let lastClock = -1;
    let lastSettings: typeof settings | undefined;
    const tick = (now: number) => {
      const video = videoRef.current, canvas = captionCanvasRef.current;
      const state = playbackState.current;
      if (video && canvas && now-lastPaint>=33 &&
          (video.currentTime !== lastClock || state.settings !== lastSettings)) {
        lastPaint=now;
        const clock = video.currentTime;
        lastClock = clock;
        lastSettings = state.settings;
        const ctx=canvas.getContext("2d");
        if (ctx) {
          const bounds=canvasRef.current?.getBoundingClientRect();
          const pixelRatio=Math.min(window.devicePixelRatio || 1,2);
          const width=Math.max(1,Math.round((bounds?.width || 1)*pixelRatio));
          const height=Math.max(1,Math.round((bounds?.height || 1)*pixelRatio));
          if(canvas.width!==width)canvas.width=width;
          if(canvas.height!==height)canvas.height=height;
          ctx.clearRect(0,0,width,height);
          if(state.data && state.isTypography && state.fontsReady){
            const cueIndex=state.lines.findIndex(cue=>clock>=cue.start && clock<cue.end);
            const cue=state.lines[cueIndex];
            if(cue){
              const position=state.settings.linePositions[cue.id] || state.settings.globalCaptionPosition;
              drawCapsnipCaption(ctx,{text:cue.words.map(word=>word.text).join(" "),...cue},clock,width,height,state.settings.caption.theme,{x:position.x/100,y:position.y/100},1,cueIndex,{color:state.settings.caption.color,accentColor:state.settings.caption.accentColor,fontSize:state.settings.caption.fontSize});
            }
          }
        }
      }
      frame=requestAnimationFrame(tick);
    };
    frame=requestAnimationFrame(tick);
    return ()=>cancelAnimationFrame(frame);
  }, [data, isTypography, fontsReady, frameWidth]);

  function moveSelection(position: Position, target = selection) {
    setSettings(current => {
      if (target === "captions") {
        if (scope === "line" && line) return { ...current, linePositions: { ...current.linePositions, [line.id]: position } };
        return { ...current, globalCaptionPosition: position, caption: { ...current.caption, position } };
      }
      if (target === "logo" && current.logo) return { ...current, logo: { ...current.logo, position } };
      return { ...current, onScreenText: current.onScreenText.map(text => text.id === target ? { ...text, position } : text) };
    });
  }
  function startDrag(event: PointerEvent<HTMLElement>, target: Selection, position: Position) {
    event.preventDefault(); event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId);
    setSelection(target); dragRef.current = { selection: target, x: event.clientX, y: event.clientY, pos: position };
  }
  function drag(event: PointerEvent<HTMLElement>) {
    const dragState = dragRef.current, bounds = canvasRef.current?.getBoundingClientRect();
    if (!dragState || !bounds) return;
    moveSelection({ x: clamp(dragState.pos.x + (event.clientX - dragState.x) / bounds.width * 100), y: clamp(dragState.pos.y + (event.clientY - dragState.y) / bounds.height * 100) }, dragState.selection);
  }
  function stopDrag() { dragRef.current = null; }
  function seek(next: number) {
    next = clamp(next, 0, duration);
    setTime(next);
    if (videoRef.current) videoRef.current.currentTime = next;
  }
  async function addAudio() {
    setError("");
    try {
      const src = await open({ filters: [{ name: "Audio", extensions: ["mp3", "wav", "m4a", "aac", "ogg", "flac"] }] });
      if (typeof src !== "string") return;
      const media = await invoke<{ duration: number }>("probe_editor_layer", { path: src, kind: "audio" });
      const start = time < duration - .25 ? time : 0;
      const end = Math.min(duration, start + media.duration);
      if (end <= start) return;
      const id = crypto.randomUUID();
      setSettings(current => ({ ...current, audio: [...(current.audio ?? []), { src, start, end, offset: 0, duration: media.duration, id, volume: 45 }] }));
      setSelection(id);
    } catch (reason) { setError(String(reason)); }
  }
  function addText() {
    const id = crypto.randomUUID();
    setSettings(current => ({ ...current, onScreenText: [...current.onScreenText, { id, text: "YOUR TEXT", styleId: "pop", color: "#FFFFFF", position: { x: 50, y: 20 }, scale: 1, opacity: 1 }] }));
    setSelection(id); setTab("text");
  }
  async function addLogo() {
    try {
      const result = await open({ multiple: false, filters: [{ name: "Logo image", extensions: ["png", "jpg", "jpeg", "webp"] }] });
      if (typeof result === "string") {
        setSettings(current => ({ ...current, logo: { src: result, position: { x: 85, y: 12 }, scale: 15, opacity: 1 } }));
        setSelection("logo"); setTab("logo");
      }
    } catch (reason) { setError(String(reason)); }
  }
  async function save() {
    setSaving(true); setError(""); videoRef.current?.pause();
    try { const output = await invoke<string>("render_clip_edit", { path, settings, words:data?.words, lineGroups:data?.lineGroups }); baseline.current=JSON.stringify({settings,words:data?.words}); onDirtyChange?.(false); setSaved(true); onSaved(output); }
    catch (reason) { setError(String(reason)); }
    finally { setSaving(false); }
  }
  const selectedText = settings.onScreenText.find(item => item.id === selection) ?? settings.onScreenText[0];
  const selectedPosition = tab === "audio" ? undefined : selection === "captions" ? captionPosition : selection === "logo" ? settings.logo?.position : selectedText?.position;
  const updateText = (changes: Partial<EditorOverlayState["onScreenText"][number]>) => selectedText && setSettings(current => ({ ...current, onScreenText: current.onScreenText.map(text => text.id === selectedText.id ? { ...text, ...changes } : text) }));
  const activeAt = (range?: TimeRange) => !range || (time >= range.start && time < range.end);
  const tracks: TimelineTrack[] = [
    { id: "video", name: "Video", kind: "video", range: trim, audio: previewMedia ? { path: previewMedia.sourcePath, volume: settings.sourceVolume } : undefined,
      onChange: next => setSettings(current => ({ ...current, trim: next })) },
    { id: "captions", name: "Transcript", kind: "captions", range: wholeClip, onSelect: () => setTab("transcript"),
      segments: lines.map(item => ({ id: item.id, start: item.start, end: item.end, text: item.words.map(word => word.text).join(" "),
        onSelect: () => { setTab("transcript"); setSelectedLine(item.id); setScope("line"); setSelection("captions"); } })) },
    ...settings.onScreenText.map(text => ({
      id: text.id, name: text.text || "Text", kind: "text" as const, range: text.range ?? wholeClip, canMove: true,
      onSelect: () => { setTab("text"); setSelection(text.id); },
      onChange: (range: TimeRange) => setSettings(current => ({ ...current, onScreenText: current.onScreenText.map(item => item.id === text.id ? { ...item, range } : item) })),
    })),
    ...(settings.logo ? [{ id: "logo", name: "Logo", kind: "logo" as const, range: settings.logo.range ?? wholeClip, canMove: true,
      onSelect: () => { setTab("logo"); setSelection("logo"); },
      onChange: (range: TimeRange) => setSettings(current => current.logo ? { ...current, logo: { ...current.logo, range } } : current) }] : []),
    ...(settings.audio ?? []).map(audio => ({
      id: audio.id, name: layerName(audio.src), kind: "audio" as const, range: audio, maxLength: audio.duration - audio.offset, availableBefore: audio.offset, canMove: true,
      audio: { path: audio.src, offset: audio.offset, volume: audio.volume },
      onSelect: () => { setTab("audio"); setSelection(audio.id); },
      onChange: (range: TimeRange, edge: string) => setSettings(current => ({ ...current, audio: current.audio?.map(item => item.id === audio.id ? { ...item, ...range, offset: Math.max(0, audio.offset + (edge === "start" ? range.start - audio.start : 0)) } : item) })),
    })),
  ];
  function editLine(item: LineGroup, text: string) {
    setTranscriptDrafts(current=>({...current,[item.id]:text}));
    const tokens=text.trim().split(/\s+/).filter(Boolean);
    if(!tokens.length)return;
    const words=tokens.map((text,index)=>({text,start:tokens.length===item.words.length?item.words[index].start:item.start+(item.end-item.start)*index/tokens.length,end:tokens.length===item.words.length?item.words[index].end:item.start+(item.end-item.start)*(index+1)/tokens.length}));
    setData(current=>{if(!current)return current;const nextLines=(current.lineGroups??groupsFor(current.words)).map(group=>group.id===item.id?{...group,words}:group);return {...current,lineGroups:nextLines,words:nextLines.flatMap(group=>group.words)};});
  }

  return <div className={embedded ? "snip-editor-overlay snip-editor-embedded" : "snip-editor-overlay"} role={embedded ? "region" : "dialog"} aria-modal={embedded ? undefined : true} aria-label="Selected clip editor">
    <div className="snip-editor-shell">
      <header className="snip-editor-header"><div><span>SNIP AI · SELECTED CLIP</span><h2>Preview & edit</h2></div>{!embedded && <div><button onClick={onClose} disabled={saving}>Show all clips</button></div>}</header>
      <div className="snip-editor-content">
        <aside className="snip-editor-lines"><h3>Transcript</h3><p>Select a line to place it separately.</p>{lines.map(item => <button className={selectedLine === item.id ? "selected" : ""} key={item.id} onClick={() => { setSelectedLine(item.id); setScope("line"); setSelection("captions"); if (videoRef.current) videoRef.current.currentTime = item.start; setTime(item.start); }}><small>{item.start.toFixed(1)}s</small>{item.words.map(word => word.text).join(" ")}{settings.linePositions[item.id] && <small>Custom position</small>}</button>)}</aside>
        <section className="snip-editor-preview-column">
          {quality && <aside className="clip-quality-card" aria-label="Selected clip quality estimate"><small>CLIP INSIGHTS</small><strong>{quality.score}<span> / 10</span></strong><p>Transcript-based estimate</p>{[['Hook',quality.hook],['Pacing',quality.pacing],['Ending',quality.completeness]].map(([name,score])=><div className="quality-metric" key={name}><span>{name}</span><b>{score}/10</b><meter min="0" max="10" value={Number(score)}/></div>)}<div className="quality-potential"><span>Share potential</span><b>{quality.score>=7?'Promising':'Needs review'}</b><small>Viral likelihood cannot be measured from the transcript alone.</small></div><p>{quality.pace} words/min · {Math.round(data?.duration||0)} seconds</p></aside>}
          <div className="snip-editor-stage"><PostTemplateFrame value={settings.postTemplate}><div ref={canvasRef} className="snip-editor-canvas" style={{ aspectRatio: `${previewWidth}/${previewHeight}`, '--clip-aspect': previewWidth / previewHeight } as CSSProperties}>
            <video ref={videoRef} src={previewSource} playsInline preload="auto"
              style={splitVisible && pip ? { position: "absolute", left: 0, top: `${pip.split}%`, height: `${100 - pip.split}%`, objectFit: "cover" } : undefined}
              onLoadStart={() => { setReadySource(""); setPreviewError(false); }}
              onLoadedData={() => setReadySource(previewSource ?? "")}
              onError={() => setPreviewError(true)}
              onLoadedMetadata={event => { const video=event.currentTarget; setMediaInfo({width:video.videoWidth || 1,height:video.videoHeight || 1,duration:Number.isFinite(video.duration)?video.duration:0}); }}
              onSeeked={event => setTime(event.currentTarget.currentTime)}
              onPlay={() => setPlaying(true)}
              onPause={event => { setPlaying(false); setTime(event.currentTarget.currentTime); }}
              onEnded={() => setPlaying(false)}
              onTimeUpdate={event => {
                const video = event.currentTarget;
                if (!video.paused && settings.trim && video.currentTime >= trim.end) { video.pause(); seek(trim.end); }
                if (video.paused || !video.requestVideoFrameCallback) setTime(video.currentTime);
              }} />
            {pip && <div className={`snip-editor-pip-frame${splitVisible ? " is-split" : ""}`}
              style={splitVisible ? { left: 0, top: 0, height: `${pip.split}%` } : {
                left: `${pip.position.x}%`, top: `${pip.position.y}%`, width: `${pip.scale}%`, visibility: pipVisible ? "visible" : "hidden",
              }}>

              <div className="snip-editor-pip-mask" style={{
                clipPath: pip.shape === "diamond" ? "polygon(50% 0,100% 50%,50% 100%,0 50%)" : pip.shape === "circle" ? "circle(50%)" : pip.shape === "rounded" ? "inset(0 round 16%)" : undefined,
              }}>
                <SyncedLayerMedia kind="video" layer={pip} master={videoRef} time={time} playing={playing} volume={0} style={{
                  objectFit: "cover", objectPosition: `${pip.crop.x}% ${pip.crop.y}%`,
                  transform: `scale(${pip.zoom ?? 1})`, transformOrigin: `${pip.crop.x}% ${pip.crop.y}%`,
                }} />
              </div>
            </div>}
            {overlay && time >= overlay.start && time < overlay.end && <div className="snip-editor-pip-frame"
              style={{ left: `${overlay.position.x}%`, top: `${overlay.position.y}%`, width: `${overlay.scale}%` }}>
              <div className="snip-editor-pip-mask" style={{ clipPath: overlay.shape === "circle" ? "circle(50%)" : overlay.shape === "diamond" ? "polygon(50% 0,100% 50%,50% 100%,0 50%)" : overlay.shape === "rounded" ? "inset(0 round 16%)" : undefined }}>
                <SyncedLayerMedia kind="video" layer={overlay} master={videoRef} time={time} playing={playing} volume={0} style={{
                  objectFit: "cover", objectPosition: `${overlay.crop.x}% ${overlay.crop.y}%`,
                  transform: `scale(${overlay.zoom ?? 1})`, transformOrigin: `${overlay.crop.x}% ${overlay.crop.y}%`,
                }} />
              </div>
            </div>}
            {(!previewSource || readySource !== previewSource) && (
              <div className="snip-preview-loading" role="status">
                {!previewError && !(usePostSource && postPreviewError) && <LoaderCircle size={26} aria-hidden="true" />}
                <span>{usePostSource && postPreviewError ? "Original clip preview unavailable." : previewError ? "Preview could not be loaded." : "Loading clip preview…"}</span>
              </div>
            )}
            {isTypography && <canvas className="snip-editor-caption-canvas" ref={captionCanvasRef} />}
            {line && settings.caption.theme !== "none" && <div className={`snip-editor-object snip-editor-captions ${selection === "captions" ? "selected" : ""}`} style={{ left: `${captionPosition.x}%`, top: `${captionPosition.y}%`, fontFamily: textStyle.font, fontSize: `${settings.caption.fontSize / 1080 * 100}cqh`, color: settings.caption.color }} onPointerDown={event => startDrag(event, "captions", captionPosition)} onPointerMove={drag} onPointerUp={stopDrag}>
              {isTypography ? <span style={{ opacity: 0 }}>Move caption</span> : <>
              {line.words.filter(word => word.start <= time).map((word, index) => <span key={index} style={{ color: time < word.end ? settings.caption.accentColor : settings.caption.color }}>{word.text}{" "}</span>)}
              </>}
            </div>}
            {data && settings.onScreenText.filter(text => activeAt(text.range)).map(text => { const style = ON_SCREEN_TEXT_THEMES.find(item => item.id === text.styleId) ?? ON_SCREEN_TEXT_THEMES[0]; return <div key={text.id} className={`snip-editor-object snip-editor-text text-style-${text.styleId} ${selection === text.id ? "selected" : ""}`} style={{ left: `${text.position.x}%`, top: `${text.position.y}%`, fontSize: `${5.5 * text.scale}cqw`, opacity: text.opacity, fontFamily: text.font ? `"${EDITOR_FONTS[text.font]}", sans-serif` : style.font, color: text.color }} onPointerDown={event => { setTab("text"); startDrag(event, text.id, text.position); }} onPointerMove={drag} onPointerUp={stopDrag}>{text.text}</div>; })}
            {data && settings.logo && activeAt(settings.logo.range) && <img className={`snip-editor-object snip-editor-logo ${selection === "logo" ? "selected" : ""}`} src={convertFileSrc(settings.logo.src)} alt="Logo overlay" draggable={false} style={{ left: `${settings.logo.position.x}%`, top: `${settings.logo.position.y}%`, width: `${settings.logo.scale}%`, opacity: settings.logo.opacity }} onPointerDown={event => { setTab("logo"); startDrag(event, "logo", settings.logo!.position); }} onPointerMove={drag} onPointerUp={stopDrag} />}
          </div></PostTemplateFrame></div>
          {(settings.audio ?? []).map(audio => <SyncedLayerMedia key={audio.id} kind="audio" layer={audio} master={videoRef} time={time} playing={playing} volume={audio.volume / 100} />)}
          <div className="snip-editor-transport" style={frameWidth ? {width:frameWidth} : undefined}><button aria-label="Play or pause clip" onClick={() => { const video = videoRef.current; if (!video) return; if (video.paused) { if (time < trim.start || time >= trim.end) seek(trim.start); void video.play(); } else video.pause(); }}>▶ / Ⅱ</button><input aria-label="Seek clip" type="range" min="0" max={duration || 1} step=".02" value={time} onChange={event => seek(Number(event.target.value))} /><span>{time.toFixed(1)} / {duration.toFixed(1)}s</span></div>
          <div className="snip-editor-help">{!data && !error ? "Video ready · loading editing controls…" : "Drag the outlined caption, text or logo to position it. Changes are saved to a new MP4."}</div>
          {error && <RecoveryPanel title="Clip editor needs attention" message={error}/>}
          {usePostSource && postPreviewError && <RecoveryPanel title="Original video needed for template preview" message={postPreviewError} />}
        </section>
        <aside className="snip-editor-controls">
          <div className="snip-editor-tabs">{(["captions", "transcript", "text", "logo", "audio"] as const).map(value => <button key={value} disabled={saving} className={tab === value ? "selected" : ""} onClick={() => { setTab(value); setSelection(value === "text" ? selectedText?.id ?? "text" : value); }}>{value[0].toUpperCase() + value.slice(1)}</button>)}</div>
          <div className={`editor-tab-content tab-${tab}`}>
          {tab === "captions" && <>
            <label className="editor-style-field"><span>Caption style</span><select value={settings.caption.theme} onChange={event => {
              const nextTheme = event.target.value;
              if (typographyLocked && isTypographyCaption(nextTheme)) { onUpgrade?.(); return; }
              const catalog = typographyTheme(nextTheme);
              setSettings(current => ({ ...current, caption: { ...current.caption, theme: nextTheme, ...(catalog ? { color: catalog.baseColor ?? "#FFFFFF", accentColor: catalog.accent ?? "#FFE500" } : {}) } }));
            }}><optgroup label="Snip AI">{ON_SCREEN_TEXT_THEMES.map(item => <option value={item.id} key={item.id}>{item.label}</option>)}</optgroup><optgroup label="Capsnip Typography">{CAPSNIP_TYPOGRAPHY_THEMES.map(item => <option value={item.name} key={item.name}>{item.label}{typographyLocked ? ` · 🔒 ${UPGRADE_LABEL}` : ""}</option>)}</optgroup></select></label>
            <div className="editor-color-row"><ColorPill label="Normal" value={settings.caption.color} onChange={value => setSettings(current => ({ ...current, caption: { ...current.caption, color:value } }))}/><ColorPill label="Emphasis" value={settings.caption.accentColor} onChange={value => setSettings(current => ({ ...current, caption: { ...current.caption, accentColor:value } }))}/></div>
            <SizeSlider label="Caption size" min={12} max={180} value={settings.caption.fontSize} onChange={value=>setSettings(current=>({...current,caption:{...current.caption,fontSize:value}}))}/>
            <div className="editor-scope"><span>Move captions</span><div className="snip-editor-two"><button className={scope === "all" ? "selected" : ""} onClick={() => { setScope("all"); setSelection("captions"); }}>All captions</button><button className={scope === "line" ? "selected" : ""} disabled={!line} onClick={() => { setSelectedLine(line?.id ?? ""); setScope("line"); setSelection("captions"); }}>One line</button></div></div>
            <p className="editor-field-hint">{scope === "all" ? "Drag to move all captions together." : "Only this line moves."}</p>
            {scope === "line" && line && <button className="editor-reset-line" onClick={() => setSettings(current => { const positions = { ...current.linePositions }; delete positions[line.id]; return { ...current, linePositions: positions }; })}>Reset this line</button>}
          </>}
          {tab === "text" && <>
            <div className="editor-section-heading"><h3>On-screen text</h3><button className="editor-add-text" onClick={addText}><Plus size={13}/>Add text</button></div>
            {settings.onScreenText.length > 1 && <select className="editor-text-selector" aria-label="Select text overlay" value={selectedText?.id} onChange={event => setSelection(event.target.value)}>{settings.onScreenText.map((item, index) => <option key={item.id} value={item.id}>{index + 1}. {item.text}</option>)}</select>}
            {selectedText ? <>
              <label className="editor-text-input"><span>Text</span><textarea rows={2} value={selectedText.text} maxLength={140} onChange={event => updateText({ text: event.target.value })}/></label>
              <ColorPill label="Text colour" value={selectedText.color} onChange={value=>updateText({color:value})}/>
              <label className="editor-style-field"><span>Font</span><select aria-label="Text font" value={selectedText.font ?? ""} onChange={event => updateText({ font: (event.target.value || undefined) as typeof selectedText.font })}><option value="">Use style font</option>{Object.keys(EDITOR_FONTS).map(font => <option key={font}>{font}</option>)}</select></label>
              <SizeSlider label="Text size" min={.2} max={3} step={.05} value={selectedText.scale} unit="×" onChange={value=>updateText({scale:value})}/>
            </> : <p className="editor-text-empty">Add text or choose a style to start.</p>}
            <details className="editor-style-picker"><summary><span>Text style</span><b>{ON_SCREEN_TEXT_THEMES.find(item=>item.id===selectedText?.styleId)?.label || '15 styles'}</b><ChevronDown size={13}/></summary><div className="snip-editor-text-grid">{ON_SCREEN_TEXT_THEMES.map(item => <button key={item.id} className={selectedText?.styleId === item.id ? "selected" : ""} onClick={event => { if (selectedText) updateText({ styleId: item.id, color: item.color }); else { const id = crypto.randomUUID(); setSettings(current => ({ ...current, onScreenText: [...current.onScreenText, { id, text: "YOUR TEXT", styleId: item.id, color: item.color, position: { x: 50, y: 20 }, scale: 1, opacity: 1 }] })); setSelection(id); } event.currentTarget.closest('details')?.removeAttribute('open'); }}><OnScreenTextPreview theme={item}/><small>{item.label}</small></button>)}</div></details>
            {selectedText && <button className="editor-remove-text" onClick={() => { setSettings(current => ({ ...current, onScreenText: current.onScreenText.filter(item => item.id !== selectedText.id) })); setSelection("text"); }}><Trash2 size={12}/>Remove text</button>}
          </>}
          {tab === "logo" && <><h3>Logo overlay</h3><button className="snip-editor-primary" onClick={() => void addLogo()}>{settings.logo ? "Replace logo" : "+ Upload logo"}</button><p className="editor-field-hint">PNG, JPEG or WebP.</p>{settings.logo && <><img className="snip-editor-logo-thumbnail" alt="Selected logo" src={convertFileSrc(settings.logo.src)}/><SizeSlider label="Logo size" min={2} max={60} value={settings.logo.scale} unit="%" onChange={value=>setSettings(current=>({...current,logo:current.logo&&{...current.logo,scale:value}}))}/><RulerSlider label="Opacity" min={.1} max={1} step={.05} value={settings.logo.opacity} onChange={value=>setSettings(current=>({...current,logo:current.logo&&{...current.logo,opacity:value}}))}/><button onClick={() => setSettings(current => ({ ...current, logo: null }))}>Remove logo</button></>}</>}
          {tab === "audio" && <div className="editor-layer-options">
            <button type="button" disabled={!data || saving || (settings.audio?.length ?? 0) >= 8} onClick={() => void addAudio()}>Add audio file</button>
            <RulerSlider label="Original video volume" min={0} max={100} value={settings.sourceVolume ?? 100} unit="%" onChange={value => setSettings(current => ({ ...current, sourceVolume: value }))} />
            {(settings.audio ?? []).map(audio => <section key={audio.id}>
              <RulerSlider label={`Volume · ${layerName(audio.src)}`} min={0} max={100} value={audio.volume} unit="%" onChange={volume => setSettings(current => ({ ...current, audio: current.audio?.map(item => item.id === audio.id ? { ...item, volume } : item) }))} />
              <button type="button" onClick={() => setSettings(current => ({ ...current, audio: current.audio?.filter(item => item.id !== audio.id) }))}>Remove audio</button>
            </section>)}
          </div>}
          {tab !== 'transcript' && selectedPosition && <fieldset className="editor-position-fields"><legend>Position</legend><div className="snip-editor-two"><label><span>X</span><input aria-label="Horizontal position" type="number" min="0" max="100" value={Math.round(selectedPosition.x)} onChange={event => moveSelection({ ...selectedPosition, x: clamp(Number(event.target.value)) })}/><small>%</small></label><label><span>Y</span><input aria-label="Vertical position" type="number" min="0" max="100" value={Math.round(selectedPosition.y)} onChange={event => moveSelection({ ...selectedPosition, y: clamp(Number(event.target.value)) })}/><small>%</small></label></div></fieldset>}
          {tab === "transcript" && <div className="editor-transcript-list"><h3>Transcript</h3><p>Change words. Original timing stays.</p>{lines.map(item=><div className="editor-transcript-row" key={item.id}><button onClick={()=>{setSelectedLine(item.id);setTime(item.start);if(videoRef.current)videoRef.current.currentTime=item.start;}}>{item.start.toFixed(1)}s <span>— {item.end.toFixed(1)}s</span></button><textarea rows={2} disabled={saving} aria-label={`Transcript at ${item.start.toFixed(1)} seconds`} value={transcriptDrafts[item.id] ?? item.words.map(word=>word.text).join(" ")} onChange={event=>editLine(item,event.target.value)}/></div>)}</div>}
          </div>
          <footer className="snip-editor-save"><button className="snip-editor-primary" onClick={()=>void save()} disabled={!data || saving || (usePostSource && !nativePreview)}>{saving ? "Saving changes…" : saved ? "Saved ✓" : "Save Changes"}</button><p>{saved ? "Saved clip is ready to export." : "Save before exporting this clip."}</p></footer>
        </aside>
      </div>
      <EditorTimeline duration={duration} time={time} tracks={tracks} selected={selection} disabled={saving || !data} onSeek={seek} videoSrc={previewSource}
        actions={<>
          <button type="button" disabled={saving || !data} onClick={() => seek(time - 1)}>−1s</button>
          <button type="button" disabled={saving || !data} onClick={() => {
            const video = videoRef.current;
            if (!video) return;
            if (!video.paused) video.pause();
            else { if (time < trim.start || time >= trim.end) seek(trim.start); void video.play().catch(() => {}); }
          }}>{playing ? "Pause" : "Play"}</button>
          <button type="button" disabled={saving || !data} onClick={() => seek(time + 1)}>+1s</button>
          <button type="button" aria-label="Open audio controls from timeline" onClick={() => setTab("audio")}>Audio</button>
          <button type="button" aria-label="Open text controls from timeline" onClick={() => setTab("text")}>Text</button>
        </>} />
      {timelineLine && <label className="editor-inline-transcript">
        <span>{timelineLine.start.toFixed(1)}–{timelineLine.end.toFixed(1)}s</span>
        <input type="text" aria-label="Edit selected timeline transcript" disabled={saving}
          value={transcriptDrafts[timelineLine.id] ?? timelineLine.words.map(word => word.text).join(" ")}
          onChange={event => editLine(timelineLine, event.target.value)} />
      </label>}
    </div>
  </div>;
}
