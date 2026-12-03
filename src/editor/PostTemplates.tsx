import { useState, type CSSProperties, type ReactNode } from "react";
import catalog from "../../electron/post-templates.json";
import { convertFileSrc, invoke, open } from "../lib/desktop";
import type { PostTemplate } from "./editorModel";
import "./PostTemplates.css";

const { presets, layout, socialLayout, textLayout } = catalog;
const art = import.meta.glob("../../electron/post-art/*.png", { eager: true, import: "default", query: "?url" }) as Record<string, string>;
const ratio = layout.width / layout.height;

export function PostTemplateFrame({ value, children, onEdit }: { value?: PostTemplate; children: ReactNode; onEdit?: (next: PostTemplate) => void }) {
  const [imageError, setImageError] = useState("");
  const preset = presets.find(item => item.id === value?.id);
  const ref = preset && "art" in preset ? preset.art : undefined;
  const geometry = ref ? socialLayout : layout;
  const captionLine = value?.autoHook ? value.resolvedHook : value?.hook;
  const captionRows = (captionLine?.trim().slice(0, 65).match(/.{1,30}(?:\s|$)|.{1,30}/gu)?.length || 1);
  const captionLift = Math.min(textLayout.maxLift, Math.max(0, value?.captionLift ?? 0));
  const usernameLift = Math.min(textLayout.maxLift, Math.max(0, value?.usernameLift ?? 0));
  const captionTop = geometry.mediaTop - textLayout.captionGap - captionRows * textLayout.lineHeight - captionLift;
  const usernameTop = captionTop - textLayout.usernameHeight - textLayout.usernameGap - usernameLift;
  const x = (pixels: number) => `${pixels / layout.width * 100}%`;
  const y = (pixels: number) => `${pixels / layout.height * 100}%`;
  const style = preset ? {
    "--post-ratio": ratio,
    "--post-bg": preset.background,
    "--post-text": preset.text,
    "--post-muted": preset.muted,
    "--post-accent": preset.accent,
    "--post-inset": x(geometry.inset),
    "--post-name-x": x(ref ? socialLayout.nameX : geometry.inset),
    "--post-name-top": y(usernameTop),
    "--post-mark-top": y(geometry.nameTop),
    "--post-handle-top": y(geometry.handleTop),
    "--post-hook-top": y(captionTop),
    "--post-hook-height": `${captionRows * textLayout.lineHeight / layout.width * 100}cqw`,
    "--post-media-top": y(geometry.mediaTop),
    "--post-media-height": y(geometry.mediaHeight),
    "--post-avatar-x": x(socialLayout.avatarX),
    "--post-avatar-y": y(socialLayout.avatarY),
    "--post-avatar-size": x(socialLayout.avatarSize),
    "--post-border": value?.borderColor ?? "transparent",
    "--post-art": ref ? `url("${art[`../../electron/post-art/${ref}.png`]}")` : undefined,
  } as CSSProperties : undefined;
  async function pickLogo() {
    if (!value || !onEdit) return;
    setImageError("");
    try {
      const file = await open({ filters: [{ name: "Profile image", extensions: ["png", "jpg", "jpeg", "webp"] }] });
      if (typeof file !== "string") return;
      await invoke("validate_post_template_logo", { path: file });
      onEdit({ ...value, logoPath: file });
    } catch (error) { setImageError(String(error)); }
  }
  return <div className="post-template-stage">
    <div className={`post-template-frame${preset ? " is-templated" : ""}${ref ? " post-social-card" : ""}${ref === "sky-social" ? " post-square-video" : ""}`} data-rounded-video={value?.roundedVideo || undefined} data-text-style={value?.textStyle ?? "plain"} style={style} aria-label={preset ? `${preset.name} template preview` : undefined}>
      {preset && value && <>
        {ref && (onEdit ? <button type="button" className="post-template-avatar post-canvas-edit" onClick={() => void pickLogo()} aria-label="Change profile logo" title="Change profile logo">
          {value.logoPath && <img src={convertFileSrc(value.logoPath)} alt="" />}
        </button> : value.logoPath && <img className="post-template-avatar" src={convertFileSrc(value.logoPath)} alt="" />)}
        {onEdit ? <>
          <input className="post-template-handle post-canvas-edit" aria-label="Username" placeholder="@username" value={value.handle || value.name} maxLength={24} onChange={event => onEdit({ ...value, name: "", handle: event.target.value })} />
          <textarea className="post-template-hook post-canvas-edit" aria-label="Caption line" placeholder={value.autoHook ? "From each clip transcript" : "Add a caption line"} value={captionLine ?? ""} readOnly={value.autoHook} maxLength={65} onChange={event => onEdit({ ...value, hook: event.target.value.replace(/\r?\n/g, " ") })} rows={captionRows} />
          {ref && <input className="post-template-border-picker" type="color" aria-label="Template border color" title="Template border color"
            value={value.borderColor ?? "#8fafd4"} onChange={event => onEdit({ ...value, borderColor: event.target.value })} />}
          {imageError && <span className="post-template-image-error" role="alert">{imageError}</span>}
        </> : <>
          {(value.handle || value.name) && <span className="post-template-handle">@{(value.handle || value.name).replace(/^@+/, "")}</span>}
          {captionLine && <div className="post-template-hook">{captionLine}</div>}
        </>}
        <span className="post-template-mark">{preset.mark}</span>
      </>}
      <div className="post-template-media">{children}</div>
      {preset && value && onEdit && <div className="post-text-style" role="group" aria-label="Template text style">
        <div className="post-position-controls">
          <label>Username height <input type="range" min="0" max={textLayout.maxLift} value={usernameLift} onChange={event => onEdit({ ...value, usernameLift: Number(event.target.value) })} /></label>
          <label>Caption height <input type="range" min="0" max={textLayout.maxLift} value={captionLift} onChange={event => onEdit({ ...value, captionLift: Number(event.target.value) })} /></label>
        </div>
        <button type="button" aria-pressed={!!value.autoHook} onClick={() => onEdit({ ...value, autoHook: !value.autoHook })}>Auto caption</button>
        <button type="button" aria-pressed={!!value.roundedVideo} onClick={() => onEdit({ ...value, roundedVideo: !value.roundedVideo })}>Round video</button>
        {(["plain", "boxed"] as const).map(mode => <button key={mode} type="button"
          aria-pressed={(value.textStyle ?? "plain") === mode} onClick={() => onEdit({ ...value, textStyle: mode })}>
          {mode === "plain" ? "Plain text" : "Boxed"}
        </button>)}
      </div>}
      {ref && value?.borderColor && <div className="post-template-border" aria-hidden="true" />}
    </div>
  </div>;
}

export function PostTemplateSettings({ value, onChange, disabled }: { value?: PostTemplate; onChange: (next?: PostTemplate) => void; disabled?: boolean }) {
  return <fieldset className="post-template-settings" disabled={disabled} aria-label="Post templates">
    <div className="post-template-presets">
      <button type="button" aria-pressed={!value} onClick={() => onChange(undefined)}>None</button>
      {presets.map(item => <button key={item.id} type="button" aria-pressed={value?.id === item.id}
        onClick={() => onChange({ name: "", handle: "", hook: "", ...value, id: item.id })}>
        <span aria-hidden="true" style={{ background: item.background, color: item.text }}>{item.mark || "●"}</span>{item.name}
      </button>)}
    </div>
  </fieldset>;
}
