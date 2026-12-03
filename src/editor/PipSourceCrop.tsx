import { useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import type { PipLayer } from "./editorModel";

export const MAX_PIP_ZOOM = 20;

const clamp = (value: number, min = 0, max = 1) => Math.max(min, Math.min(max, value));

export default function PipSourceCrop({ stage, video, layer, onChange, onDone }: {
  stage: RefObject<HTMLDivElement | null>;
  video: RefObject<HTMLVideoElement | null>;
  layer: PipLayer;
  onChange: (next: Pick<PipLayer, "crop" | "zoom">) => void;
  onDone: () => void;
}) {
  const [bounds, setBounds] = useState<{ x: number; y: number; w: number; h: number }>();
  const drag = useRef<{ x: number; y: number; left: number; top: number; moving: boolean } | null>(null);

  useLayoutEffect(() => {
    const container = stage.current, player = video.current;
    if (!container || !player) return;
    const measure = () => {
      const parent = container.getBoundingClientRect();
      const box = player.getBoundingClientRect();
      if (!player.videoWidth || !player.videoHeight || !box.width || !box.height) return;
      const scale = Math.min(box.width / player.videoWidth, box.height / player.videoHeight);
      const w = player.videoWidth * scale, h = player.videoHeight * scale;
      setBounds({ x: box.left - parent.left + (box.width - w) / 2, y: box.top - parent.top + (box.height - h) / 2, w, h });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    observer.observe(player);
    player.addEventListener("loadedmetadata", measure);
    measure();
    return () => { observer.disconnect(); player.removeEventListener("loadedmetadata", measure); };
  }, [stage, video]);

  if (!bounds) return <div className="pip-crop-loading" role="status">Loading source frame…</div>;
  // Use the same aspect ratio as the export filter for the selected PiP shape.
  const ratio = layer.shape === "split" ? (9 / 16) / (layer.split / 100) : 1;
  const baseWidth = Math.min(bounds.w, bounds.h * ratio);
  const width = baseWidth / (layer.zoom ?? 1);
  const height = width / ratio;
  const left = (bounds.w - width) * layer.crop.x / 100;
  const top = (bounds.h - height) * layer.crop.y / 100;

  function save(x: number, y: number, w: number) {
    if (!bounds) return;
    const h = w / ratio;
    const horizontal = bounds.w - w, vertical = bounds.h - h;
    onChange({
      zoom: baseWidth / w,
      crop: {
        x: horizontal > .001 ? 100 * clamp(x / horizontal) : layer.crop.x,
        y: vertical > .001 ? 100 * clamp(y / vertical) : layer.crop.y,
      },
    });
  }

  function point(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: clamp(event.clientX - box.left, 0, box.width), y: clamp(event.clientY - box.top, 0, box.height) };
  }

  return <div className="pip-crop-surface" tabIndex={0} role="group" aria-label="PiP source area"
    style={{ left: bounds.x, top: bounds.y, width: bounds.w, height: bounds.h }}
    onKeyDown={event => {
      if (event.key === "Escape") { event.preventDefault(); onDone(); return; }
      const dx = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
      const dy = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
      if (!dx && !dy) return;
      event.preventDefault();
      const step = event.shiftKey ? 12 : 2;
      save(left + dx * step, top + dy * step, width);
    }}
    onPointerDown={event => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      const { x, y } = point(event);
      drag.current = { x, y, left, top, moving: (event.target as HTMLElement).classList.contains("pip-crop-move") };
    }}
    onPointerMove={event => {
      const start = drag.current;
      if (!start || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
      const { x, y } = point(event);
      if (start.moving) { save(start.left + x - start.x, start.top + y - start.y, width); return; }
      const dx = x - start.x, dy = y - start.y;
      if (Math.abs(dx) + Math.abs(dy) < 4) return;
      const w = clamp(Math.min(Math.abs(dx), Math.abs(dy) * ratio), baseWidth / MAX_PIP_ZOOM, baseWidth);
      save(start.x + (dx < 0 ? -w : 0), start.y + (dy < 0 ? -w / ratio : 0), w);
    }}
    onLostPointerCapture={() => { drag.current = null; }}>
    <div className="pip-crop-box" style={{ left, top, width, height }}>
      <span className="pip-crop-move">Move</span>
    </div>
    <span className="pip-crop-help">Drag to draw or move the source area</span>
  </div>;
}
