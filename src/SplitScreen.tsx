import { useRef, useState, type CSSProperties, type PointerEvent } from "react";

export type CropRegion = { x: number; y: number; w: number; h: number };

const corners = [
  { name: "top left", className: "nw", x: -1, y: -1 },
  { name: "top right", className: "ne", x: 1, y: -1 },
  { name: "bottom left", className: "sw", x: -1, y: 1 },
  { name: "bottom right", className: "se", x: 1, y: 1 },
] as const;
type Corner = typeof corners[number];
type Drag = { index: number; region: CropRegion; x: number; y: number; width: number; height: number; corner?: Corner };
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

function moveRegion(region: CropRegion, dx: number, dy: number) {
  return { ...region, x: clamp(region.x + dx, 0, 1 - region.w), y: clamp(region.y + dy, 0, 1 - region.h) };
}

function resizeRegion(region: CropRegion, corner: Corner, delta: number) {
  const anchorX = corner.x < 0 ? region.x + region.w : region.x;
  const anchorY = corner.y < 0 ? region.y + region.h : region.y;
  const maximum = Math.min((corner.x < 0 ? anchorX : 1 - anchorX) / region.w, (corner.y < 0 ? anchorY : 1 - anchorY) / region.h);
  const minimum = Math.min(maximum, Math.max(.02 / region.w, .02 / region.h));
  const scale = clamp(1 + delta, minimum, maximum);
  const w = region.w * scale, h = region.h * scale;
  return { x: Math.max(0, corner.x < 0 ? anchorX - w : anchorX), y: Math.max(0, corner.y < 0 ? anchorY - h : anchorY), w, h };
}

export function SplitScreen({ src, value, onChange, showGuides, showControls = true }: {
  src: string;
  value: CropRegion[];
  onChange: (regions: CropRegion[]) => void;
  showGuides: boolean;
  showControls?: boolean;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [aspect, setAspect] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  const update = (index: number, region: CropRegion) => onChange(value.map((current, i) => i === index ? region : current));

  function start(event: PointerEvent<HTMLButtonElement>, index: number, region: CropRegion, corner?: Corner) {
    const bounds = surface.current?.getBoundingClientRect();
    if (event.button !== 0 || !event.isPrimary || drag.current || !bounds?.width || !bounds.height) return;
    setActive(index);
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { index, region, x: event.clientX, y: event.clientY, width: bounds.width, height: bounds.height, corner };
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const state = drag.current;
    if (!state || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const { index, region, corner, width, height } = state;
    const dx = event.clientX - state.x, dy = event.clientY - state.y;
    const regionWidth = region.w * width, regionHeight = region.h * height;
    const next = corner
      ? resizeRegion(region, corner, (dx * corner.x * regionWidth + dy * corner.y * regionHeight) / (regionWidth ** 2 + regionHeight ** 2))
      : moveRegion(region, dx / width, dy / height);
    update(index, next);
  }

  return <div className="split-main-editor"><div className="split-source">
    <video src={src} controls={showControls} preload="metadata" playsInline onLoadedMetadata={event => {
      const { videoWidth, videoHeight } = event.currentTarget;
      if (!videoWidth || !videoHeight) return;
      const ratio = videoWidth / videoHeight;
      setAspect(ratio);
      if (value.length === 2) return;
      const w = Math.max(.02, Math.min(.4, .7 / ratio)), h = Math.max(.02, Math.min(.7, w * ratio));
      onChange([{ x: .25 - w / 2, y: .5 - h / 2, w, h }, { x: .75 - w / 2, y: .5 - h / 2, w, h }]);
    }} />
    {showGuides && aspect > 0 && <div ref={surface} className="split-frame-area" style={{ "--split-source-aspect": aspect } as CSSProperties}>
      {value.map((region, i) => {
        const name = i === 0 ? "Top" : "Bottom";
        const handles = [undefined, ...corners];
        return <div key={i} className={`split-region region-${i}${active === i ? " is-active" : ""}`}
          style={{ left: `${region.x * 100}%`, top: `${region.y * 100}%`, width: `${region.w * 100}%`, height: `${region.h * 100}%` }}>
          {handles.map(corner => <button key={corner?.className ?? "move"} type="button"
            className={corner ? `split-frame-handle ${corner.className}` : "split-frame-move"}
            aria-label={corner ? `Resize ${name.toLowerCase()} frame from ${corner.name}` : `Move ${name.toLowerCase()} frame`}
            onFocus={() => setActive(i)}
            onPointerDown={event => start(event, i, region, corner)} onPointerMove={move}
            onLostPointerCapture={() => { drag.current = null; }}
            onKeyDown={event => {
              const x = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
              const y = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
              if (!x && !y) return;
              event.preventDefault();
              const step = event.shiftKey ? .04 : .01;
              update(i, corner ? resizeRegion(region, corner, (x * corner.x + y * corner.y) * step) : moveRegion(region, x * step, y * step));
            }}>{!corner && <span>{i + 1} · {name}</span>}</button>)}
        </div>;
      })}
    </div>}
  </div></div>;
}
