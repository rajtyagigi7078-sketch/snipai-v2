export type Position = { x: number; y: number };
export type TimeRange = { start: number; end: number };
export type PostTemplate = { id: string; name: string; handle: string; hook: string; logoPath?: string; borderColor?: string; captionLift?: number; usernameLift?: number; roundedVideo?: boolean; autoHook?: boolean; resolvedHook?: string; textStyle?: "plain" | "boxed" };
export type AudioLayer = TimeRange & { id: string; src: string; offset: number; duration: number; volume: number };
export type PipShape = "square" | "circle" | "rounded" | "diamond" | "split";
export type PipLayer = TimeRange & { src: string; offset: number; duration: number; shape: PipShape; position: Position; crop: Position; zoom?: number; scale: number; split: number };

export const EDITOR_FONTS = {
  Poppins: "Poppins",
  Anton: "Anton",
  Nunito: "Nunito",
  Oswald: "Oswald",
  Teko: "Teko",
} as const;

export type CaptionAppearance = {
  theme: string;
  color: string;
  accentColor: string;
  fontFamily: string;
  fontSize: number;
  position: Position;
};

export type OnScreenText = {
  id: string;
  text: string;
  styleId: string;
  color: string;
  position: Position;
  scale: number;
  opacity: number;
  font?: keyof typeof EDITOR_FONTS;
  range?: TimeRange;
};

export type LogoOverlay = {
  src: string;
  position: Position;
  scale: number;
  opacity: number;
  range?: TimeRange;
};

export type EditorOverlayState = {
  caption: CaptionAppearance;
  globalCaptionPosition: Position;
  linePositions: Record<string, Position>;
  onScreenText: OnScreenText[];
  logo: LogoOverlay | null;
  trim?: TimeRange;
  audio?: AudioLayer[];
  sourceVolume?: number;
  pip?: PipLayer;
  overlay?: PipLayer;
  postTemplate?: PostTemplate;
};

export const DEFAULT_EDITOR_OVERLAYS: EditorOverlayState = {
  caption: {
    theme: "pop",
    color: "#ffffff",
    accentColor: "#ffd84a",
    fontFamily: "Anton, sans-serif",
    fontSize: 72,
    position: { x: 50, y: 72 },
  },
  globalCaptionPosition: { x: 50, y: 72 },
  linePositions: {},
  onScreenText: [],
  logo: null,
};

export function positionStyle(position: Position) {
  return { left: `${position.x}%`, top: `${position.y}%` };
}
