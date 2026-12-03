import GenerationError from './GenerationError';
import ErrorModal from './ErrorModal';
import RecoveryPanel from './RecoveryPanel';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import "./App.css";

import {
  ArrowRight,
  BadgeDollarSign,
  Captions,
  Check,
  Clapperboard,
  Clock3,
  ChevronDown,
  Copy,
  Cpu,
  ExternalLink,
  FileVideo,
  Film,
  FolderOpen,
  History as HistoryIcon,
  LayoutTemplate,
  Link2,
  LoaderCircle,
  LockKeyhole,
  Play,
  RotateCcw,
  Scissors,
  Settings,
  ShieldCheck,
  Sparkles,
  Upload,
  WandSparkles,
  ImagePlus,
  Type,
  X,
} from "lucide-react";

import { convertFileSrc, invoke, listen, openPath, open } from "./lib/desktop";

import LicenseActivation from "./LicenseActivation";
import ClipEditor from "./editor/ClipEditor";
import DeviceLogout from "./DeviceLogout";
import { pipelineStageFromLine, generationErrorMessage, captionBatchProgress, type CaptionBatchProgress } from "./lib/pipelineStatus";
import RenderProgress from './RenderProgress';
import GenerationComplete from './GenerationComplete';
import ReportIssueButton from './ReportIssueButton';
import { CAPSNIP_TYPOGRAPHY_THEMES } from "./editor/capsnipTypography";
import { isTypographyCaption, UPGRADE_LABEL, type FreePlan } from "./lib/license";
import "./NextTheme.css";
import "./Redesign.css";
import "./Version14Workspace.css";
import "./CompactWorkspace.css";
import {SplitScreen, type CropRegion} from './SplitScreen';
import SourceTimeline, { type SourceLayers, type SourceLayerTool } from "./editor/SourceTimeline";
import { PostTemplateFrame, PostTemplateSettings } from "./editor/PostTemplates";
import type { PostTemplate } from "./editor/editorModel";

const CaptionThemePreview = lazy(() => import("./CaptionThemePreview"));

type Format = "1:1" | "16:9" | "9:16";

const AUDIO_LANGUAGES = [
  ["hinglish", "Hinglish (Hindi + English)"], ["english", "English"],
  ["hindi", "Hindi"], ["spanish", "Spanish"], ["portuguese", "Portuguese"], ["french", "French"],
  ["german", "German"], ["tamil", "Tamil"], ["telugu", "Telugu"],
  ["bengali", "Bengali"], ["marathi", "Marathi"], ["gujarati", "Gujarati"],
  ["punjabi", "Punjabi"], ["kannada", "Kannada"], ["malayalam", "Malayalam"],
] as const;
type AudioLanguage = (typeof AUDIO_LANGUAGES)[number][0];

const CAPTION_STYLES = [
  { name: "none", label: "None", description: "Export clips without captions." },
  { name: "pop", label: "Pop", description: "Word-by-word pop with a quick scale-up." },
  { name: "bold-center", label: "Bold Center", description: "One bold word at a time, centered and static." },
  { name: "bounce", label: "Steady Highlight", description: "Pink active-word highlight with a soft fade; captions stay anchored." },
  { name: "highlight-box", label: "Teal Highlight Box", description: "White active word on a deep teal highlight." },
  { name: "karaoke", label: "Karaoke", description: "League Spartan; each spoken word instantly fills with electric cyan." },
  { name: "minimal", label: "Minimal Fade", description: "One clean word at a time with a gentle fade and no position changes." },
  { name: "podcast", label: "Podcast", description: "A fixed dark word panel; yellow color follows the spoken word without movement." },
  { name: "typewriter", label: "Typewriter", description: "Retro condensed Teko lettering revealed character by character." },
  { name: "kinetic", label: "Kinetic", description: "Oswald two-line groups with steady cyan word highlighting and no vertical movement." },
  { name: "punch", label: "Punch", description: "Comic-book stamp motion, directional slide, and alternating neon red/yellow words." },
  { name: "yellow-stack", label: "Sunny Stack", description: "Bold yellow two-line captions, like your first reference." },
  { name: "violet-pill", label: "Violet Pill", description: "White words with a violet active-word pill." },
  { name: "dual-line", label: "Dual-Line Lyric", description: "A bold gold line followed by the next line in a softer contrasting style." },
  { name: "bold-karaoke", label: "Reel Karaoke", description: "Compact uppercase captions; the yellow active word fades in without popping." },
  { name: "soft-lyric", label: "Soft Lyric", description: "Smaller centered lyrics with a gentle fade and no bouncing." },
  ...CAPSNIP_TYPOGRAPHY_THEMES,
] as const;

type CaptionThemeName =
  (typeof CAPTION_STYLES)[number]["name"];

function isCaptionThemeName(value: string): value is CaptionThemeName {
  return CAPTION_STYLES.some((item) => item.name === value);
}

export function AudioLanguagePicker({
  value,
  onChange,
}: {
  value: AudioLanguage;
  onChange: (value: AudioLanguage) => void;
}) {
  const [open, setOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);
  const label = AUDIO_LANGUAGES.find(([id]) => id === value)?.[1] ?? value;

  return (
    <div
      className={`language-detection-note audio-language-picker ${open ? "is-open" : ""}`}
      ref={pickerRef}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setOpen(false);
          pickerRef.current?.querySelector<HTMLButtonElement>(".audio-language-trigger")?.focus();
        }
      }}
    >
      <span className="audio-language-label">Audio language</span>
      <button
        type="button"
        className="audio-language-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span>{label}</span>
        <ChevronDown size={15} aria-hidden="true" />
      </button>
      {open && (
        <div className="audio-language-menu" role="menu" aria-label="Choose audio language">
          {AUDIO_LANGUAGES.map(([option, optionLabel]) => (
            <button
              key={option}
              type="button"
              role="menuitemradio"
              aria-checked={value === option}
              className={`audio-language-option ${value === option ? "selected" : ""}`}
              onClick={() => {
                onChange(option);
                setOpen(false);
                pickerRef.current?.querySelector<HTMLButtonElement>(".audio-language-trigger")?.focus();
              }}
            >
              <span>{optionLabel}</span>
              {value === option && <Check size={14} aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const processingStages = [
  {
    title: "Preparing video",
    description: "Getting your video ready for processing",
    icon: FileVideo,
  },
  {
    title: "Transcribing audio",
    description: "Listening to your audio and turning speech into words.",
    icon: WandSparkles,
  },
  {
    title: "Finding best moments",
    description: "Finding complete ideas and moments worth sharing.",
    icon: Sparkles,
  },
  {
    title: "Creating clips",
    description: "Cutting and framing your selected moments.",
    icon: Scissors,
  },
  {
    title: "Applying captions",
    description: "Adding your caption style, text and logo.",
    icon: Captions,
  },
  {
    title: "Finalizing",
    description: "Preparing your clips for export",
    icon: Check,
  },
];

function getFileName(path: string) {
  return (
    path.split("/").pop()?.split("\\").pop() ||
    "Selected video"
  );
}

type LocalVideoPreviewProps = {
  path: string;
  index: number;
  onPlay: () => void;
  onPause: () => void;
};

function LocalVideoPreview({
  path,
  index,
  onPlay,
  onPause,
}: LocalVideoPreviewProps) {
  const [blobUrl, setBlobUrl] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    setLoading(true);
    setError("");
    setBlobUrl("");
    try {
      // Stream from the desktop media protocol directly. Fetching the entire clip
      // as a Blob failed for some local output paths and duplicated memory use.
      setBlobUrl(convertFileSrc(path));
      setLoading(false);
    } catch (err) {
      setLoading(false);
      setError(err instanceof Error ? err.message : "Unable to load preview.");
    }
  }, [path, index, retry]);

  if (loading) {
    return (
      <div className="clip-video-loading">
        <div className="clip-video-loading-spinner" />
        <span>Loading previewÃ¢â‚¬Â¦</span>
      </div>
    );
  }

  if (error || !blobUrl) {
    return (
      <div className="clip-video-error">
        <div className="clip-video-error-icon">
          <FileVideo size={20} />
        </div>

        <strong>Preview couldn't load</strong>

        <span>{error || "Video preview unavailable."}</span>

        <button
          type="button"
          className="clip-video-retry"
          onClick={(event) => {
            event.stopPropagation();
            setRetry((value) => value + 1);
          }}
        >
          Retry preview
        </button>
      </div>
    );
  }

  return (
    <video
      key={blobUrl}
      src={blobUrl}
      autoPlay
      loop
      muted
      preload="none"
      playsInline
      onLoadedMetadata={(event) => {
        const video = event.currentTarget;

        console.log(
          `[Snip AI] Clip ${index + 1} ready`,
          {
            duration: video.duration,
            width: video.videoWidth,
            height: video.videoHeight,
          },
        );
      }}
      onCanPlay={() => {
        console.log(
          `[Snip AI] Clip ${index + 1} can play`,
        );
      }}
      onError={(event) => {
        const video = event.currentTarget;

        console.error(
          `[Snip AI] Clip ${index + 1} playback error`,
          {
            code: video.error?.code,
            message: video.error?.message,
          },
        );
        setError(video.error?.message || "Could not stream this local video.");
      }}
      onPlay={onPlay}
      onPause={onPause}
      onEnded={onPause}
    />
  );
}

type WorkspacePage = "auto-clipping" | "history" | "settings";
type GenerationRecord = {
  id: string;
  createdAt: string;
  videoName: string;
  format: Format;
  template: string;
  clipCount: number;
  paths: string[];
  socialCaptions?: string[];
  kind?: "clips" | "caption";
};

type GeneratedClipsResult = {
  paths: string[];
  social_captions: string[];
  failedClips?: number;
  warnings?: string[];
};

type HardwareProfile = {
  version: number;
  transcription: {
    device: "gpu" | "cuda" | "cpu";
    faster_whisper_device?: "cuda" | "cpu";
    swift_device?: "dml" | "webgpu" | "cpu";
  };
  video: { mode: string; encoder: string };
};

function transcriptionHardwareLabel(profile: HardwareProfile): string {
  const legacyDevice = profile.transcription.device === "cuda" ? "cuda" : "cpu";
  const swift = (profile.transcription.swift_device ?? legacyDevice).toUpperCase();
  const whisper = (profile.transcription.faster_whisper_device ?? legacyDevice).toUpperCase();
  return `Hinglish ${swift} · English ${whisper}`;
}

const HISTORY_STORAGE_KEY = "snip-ai-generation-history-v1";
const SETTINGS_STORAGE_KEY = "snip-ai-settings-v1";

function readStoredHistory(): GenerationRecord[] {
  try {
    const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function formatHistoryDate(value: string) {
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(value));
  } catch {
    return value;
  }
}

function HistoryPage({
  history,
  onOpenRecord,
  onOpenFolder,
  onClear,
}: {
  history: GenerationRecord[];
  onOpenRecord: (record: GenerationRecord) => void;
  onOpenFolder: (paths: string[]) => void;
  onClear: () => void;
}) {
  return (
    <section className="workspace-page">
      <div className="page-header-row">
        <div>
          <p className="eyebrow">HISTORY</p>
          <h1>Generation history.</h1>
          <p className="subtitle">A local record of the clip sets you have generated in Snip AI.</p>
        </div>
        {history.length > 0 && <button type="button" className="danger-page-button" onClick={onClear}>Clear history</button>}
      </div>

      {history.length === 0 ? (
        <div className="page-empty-state">
          <div className="page-empty-icon"><HistoryIcon size={24} /></div>
          <h2>No generation history</h2>
          <p>Your completed generations will appear here automatically.</p>
        </div>
      ) : (
        <div className="history-list">
          {history.map((record, index) => (
            <article className="history-row" key={record.id}>
              <div className="history-index">{String(index + 1).padStart(2, "0")}</div>
              <div className="history-main">
                <strong>{record.videoName || "Untitled video"}</strong>
                 <span>{formatHistoryDate(record.createdAt)} Ã‚Â· {record.clipCount} clips Ã‚Â· {record.format} Ã‚Â· {record.template}</span>
              </div>
              <div className="history-actions">
                <button type="button" className="secondary-page-button" onClick={() => onOpenRecord(record)}><Play size={14} /> Preview</button>
                <button type="button" className="ghost-page-button" onClick={() => onOpenFolder(record.paths)}><FolderOpen size={14} /></button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

export function SettingsPage({
  defaultFormat,
  setDefaultFormat,
  defaultClipCount,
  setDefaultClipCount,
  hardwareProfile,
  hardwareProfileLoading,
  hardwareProfileError,
  onRedetectHardware,
  onReset,
  freePlan,
  onUpgrade,
}: {
  defaultFormat: Format;
  setDefaultFormat: (value: Format) => void;
  defaultClipCount: number;
  setDefaultClipCount: (value: number) => void;
  hardwareProfile: HardwareProfile | null;
  hardwareProfileLoading: boolean;
  hardwareProfileError: string;
  onRedetectHardware: () => void;
  onReset: () => void;
  freePlan?: FreePlan | null;
  onUpgrade?: () => void;
}) {
  return (
    <section className="workspace-page settings-page">
      <div className="page-header-row">
        <div>
          <p className="eyebrow">SETTINGS</p>
          <h1>Snip AI settings.</h1>
          <p className="subtitle">Choose the defaults used when you start a new generation. Changes are saved on this computer.</p>
        </div>
        <div className="page-header-badge"><ShieldCheck size={15} /> Local settings</div>
      </div>

      <div className="settings-grid">
        <div className="settings-card">
          <div className="settings-card-title"><div className="settings-card-icon"><Film size={17} /></div><div><strong>Generation defaults</strong><span>Starting values for Create.</span></div></div>
          <label className="settings-label">Default video format</label>
          <div className="settings-choice-row">
            {(["1:1", "16:9", "9:16"] as Format[]).map((item) => <button type="button" key={item} className={`settings-choice ${defaultFormat === item ? "selected" : ""}`} onClick={() => setDefaultFormat(item)}>{item}</button>)}
          </div>

          <label className="settings-label">Default clip count <strong>{defaultClipCount}</strong></label>
          <input className="settings-range" type="range" min="1" max="10" value={defaultClipCount} onChange={(event) => setDefaultClipCount(Number(event.target.value))} />

          <div className="settings-switch-row">
            <div className="settings-info-note">
              <LayoutTemplate size={16} />
              <div>
                <strong>FFmpeg caption styles</strong>
                <span>The selected caption theme is used consistently for generated clips.</span>
              </div>
            </div>
          </div>
        </div>

        <div className="settings-card hardware-settings-card">
          <div className="settings-card-title"><div className="settings-card-icon"><Cpu size={17} /></div><div><strong>Hardware profile</strong><span>Saved for future processing on this computer.</span></div></div>
          <div className={`hardware-profile-status ${hardwareProfileError ? "has-error" : ""}`} role="status" aria-live="polite">
            <span className="hardware-profile-dot" />
            <div>
              <strong>{hardwareProfileLoading ? "Checking this computerâ€¦" : hardwareProfileError ? "Hardware check needs attention" : hardwareProfile ? `${transcriptionHardwareLabel(hardwareProfile)} Â· ${hardwareProfile.video.encoder}` : "Hardware profile not available"}</strong>
              <span>{hardwareProfileError || (hardwareProfile ? "English and Hinglish transcription run locally on CPU. No CUDA installation is required." : "Snip AI will retry detection before processing.")}</span>
            </div>
          </div>
          <button type="button" className="hardware-redetect-button" onClick={onRedetectHardware} disabled={hardwareProfileLoading}>
            {hardwareProfileLoading ? <LoaderCircle size={14} className="button-spinner" /> : <RotateCcw size={14} />}
            {hardwareProfileLoading ? "Checkingâ€¦" : "Re-detect hardware"}
          </button>
        </div>

        <div className="settings-card">
          <div className="settings-card-title"><div className="settings-card-icon"><FolderOpen size={17} /></div><div><strong>Storage</strong><span>Where Snip AI keeps generated files.</span></div></div>
          <div className="storage-path-box"><span>Generated clips</span><strong>~/Downloads/Snip AI Clips</strong><small>Output location is managed by the local desktop app.</small></div>
          <div className="storage-path-box"><span>Downloaded YouTube videos</span><strong>~/Downloads/Snip AI Downloads</strong><small>Downloaded source videos stay on this computer.</small></div>
        </div>
      </div>

      {freePlan ? <div className="settings-card license-settings-card">
        <strong>Snip AI Free</strong>
        <p>15 caption styles · {freePlan.remaining} of 10 YouTube links available in 24 hours</p>
        <button type="button" className="settings-choice" onClick={onUpgrade}>{UPGRADE_LABEL}</button>
      </div> : <LicenseActivation />}

      {hardwareProfileError && <RecoveryPanel title="Hardware check needs attention" message={hardwareProfileError}/>}
      <div className="settings-footer"><span><ShieldCheck size={14} /> Settings are stored locally on this device.</span><button type="button" className="ghost-page-button" onClick={onReset}>Reset defaults</button></div>
    </section>
  );
}

function App({ freePlan = null, onUpgrade, onRefreshPlan }: { freePlan?: FreePlan | null; onUpgrade?: () => void; onRefreshPlan?: () => Promise<void> }) {
  const [editingClip, setEditingClip] = useState<string | null>(null);
  const [editorDirty, setEditorDirty] = useState(false);
  const [editorBusy, setEditorBusy] = useState(false);
  const [autoScreenText, setAutoScreenText] = useState(false);
  const [generationLogo, setGenerationLogo] = useState("");
  const [generationLogoEnabled, setGenerationLogoEnabled] = useState(false);
  const [hardwareProfile, setHardwareProfile] = useState<HardwareProfile | null>(null);
  const [hardwareProfileLoading, setHardwareProfileLoading] = useState(true);
  const [hardwareProfileError, setHardwareProfileError] = useState("");

  const refreshHardwareProfile = useCallback(async (forceDetect: boolean) => {
    setHardwareProfileLoading(true);
    setHardwareProfileError("");
    try {
      const profile = await invoke<HardwareProfile>("get_hardware_profile", { forceDetect });
      setHardwareProfile(profile);
    } catch (error) {
      setHardwareProfileError(typeof error === "string" ? error : "Could not read the saved hardware profile.");
    } finally {
      setHardwareProfileLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshHardwareProfile(false);
  }, [refreshHardwareProfile]);

  const [splitEnabled,setSplitEnabled]=useState(false);
  const [setupTool, setSetupTool] = useState<"frame" | "audio" | "transcript" | "text" | "logo" | "captions" | "templates">("frame");
  const [postTemplate, setPostTemplate] = useState<PostTemplate>();
  const [frameTool, setFrameTool] = useState<"format" | "split" | "pip" | "overlay">("format");
  const sourceLayerTool = setupTool === "audio" ? "audio" : setupTool === "frame" && (frameTool === "pip" || frameTool === "overlay") ? frameTool : null;
  const [sourceControlsHost, setSourceControlsHost] = useState<HTMLDivElement | null>(null);
  const [sourceTimelineHost, setSourceTimelineHost] = useState<HTMLDivElement | null>(null);
  const [splitRegions,setSplitRegions]=useState<CropRegion[]>([]);
  const [format, setFormat] = useState<Format>(() => {
    try {
      const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
      const saved = raw ? JSON.parse(raw).defaultFormat : "1:1";
      return ["1:1", "16:9", "9:16"].includes(saved) ? saved as Format : "1:1";
    } catch {
      return "1:1";
    }
  });
  const [template, setTemplate] = useState<CaptionThemeName>("pop");
  useEffect(() => {
    if (freePlan && isTypographyCaption(template)) setTemplate("pop");
  }, [freePlan, template]);
  const [audioLanguage, setAudioLanguage] = useState<AudioLanguage>("hinglish");
  const [differentCaptions] = useState(() => {
    try {
      const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
      return raw ? JSON.parse(raw).defaultDifferentCaptions !== false : true;
    } catch {
      return true;
    }
  });

  const [dragging, setDragging] = useState(false);
  const [youtubeLink, setYoutubeLink] = useState("");
  const [isDownloading, setIsDownloading] = useState(false);
  const [liveMode, setLiveMode] = useState(false);
  const liveCount = 5;
  const [finishingLive, setFinishingLive] = useState(false);
  const [liveBoundaries, setLiveBoundaries] = useState<number[]>([]);
  const [downloadPreview, setDownloadPreview] = useState<{ title: string; thumbnail: string } | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<{
    percent: number | null;
    downloadedBytes: number;
    totalBytes: number | null;
    speed: string;
    eta: string;
    stage: string;
      savedMoments?: number;
      acceptingMoments?: boolean;
  }>({ percent: null, downloadedBytes: 0, totalBytes: null, speed: "", eta: "", stage: "Connecting to YouTube" });
  const downloadInFlightRef = useRef(false);
  const cancelDownloadRef = useRef(false);
  const [isStoppingDownload, setIsStoppingDownload] = useState(false);
  const [videoName, setVideoName] = useState("");
  const [videoPath, setVideoPath] = useState("");
  const [videoDuration, setVideoDuration] = useState(0);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(0);
  const [sourceLayers, setSourceLayers] = useState<SourceLayers>({});
  const [youtubeVideoSelected, setYoutubeVideoSelected] = useState(false);
  const videoPathRef = useRef("");

  useEffect(() => {
    let active = true;
    let unlistenProgress: (() => void) | undefined;
    let unlistenPreview: (() => void) | undefined;
    void listen<{
      percent: number | null;
      downloadedBytes: number;
      totalBytes: number | null;
      speed: string;
      eta: string;
      stage: string;
      savedMoments?: number;
      acceptingMoments?: boolean;
      liveMode?: boolean;
    }>("youtube-download-progress", (event) => {
      if (!active) return;
      const p = event.payload;
      if (p.liveMode !== undefined) setLiveMode(p.liveMode);
      setDownloadProgress({
        percent: typeof p.percent === "number" ? Math.max(0, Math.min(100, p.percent)) : null,
        downloadedBytes: Number(p.downloadedBytes) || 0,
        totalBytes: typeof p.totalBytes === "number" ? p.totalBytes : null,
        speed: p.speed || "",
        eta: p.eta || "",
        stage: p.stage || "Downloading video",
        savedMoments: p.savedMoments,
        acceptingMoments: p.acceptingMoments
      });
    }).then((stop) => {
      if (active) unlistenProgress = stop;
      else stop();
    });
    void listen<{ title: string; thumbnail: string }>("youtube-download-preview", (event) => {
      if (!active) return;
      const title = event.payload.title?.trim();
      const thumbnail = event.payload.thumbnail?.trim();
      if (title && thumbnail) setDownloadPreview({ title, thumbnail });
    }).then((stop) => {
      if (active) unlistenPreview = stop;
      else stop();
    });
    return () => { active = false; unlistenProgress?.(); unlistenPreview?.(); };
  }, []);


  const [isProcessing, setIsProcessing] = useState(false);
  const [isCanceling, setIsCanceling] = useState(false);
  const cancelRequestedRef = useRef(false);
  const [requestedClips, setRequestedClips] = useState(() => {
    try {
      const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
      const value = Number(raw ? JSON.parse(raw).defaultClipCount : 5);
      return Number.isFinite(value) ? Math.min(10, Math.max(1, Math.round(value))) : 5;
    } catch {
      return 5;
    }
  });
  const [processingProgress, setProcessingProgress] =
    useState(0);
  const [clipDurationSeconds, setClipDurationSeconds] = useState(0);
  const [processingStage, setProcessingStage] = useState(0);
  const [processingDetail, setProcessingDetail] = useState("");
  const [captionBatch, setCaptionBatch] = useState<CaptionBatchProgress | null>(null);
  const processingStarted = useRef(0);
  const [generationTiming, setGenerationTiming] = useState<{ firstClip: string; seconds: number } | null>(null);
  const [estimatedFinish, setEstimatedFinish] = useState<number | null>(null);
  const renderStartedAt = useRef<number | null>(null);
  const renderClipCount = useRef(0);
  const liveBatchActive = useRef(false);
  const renderedClipIds = useRef(new Set<string>());
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  useEffect(() => {
    if (!isProcessing) return;
    const timer = window.setInterval(() => setElapsedSeconds(Math.floor((performance.now() - processingStarted.current) / 1000)), 250);
    return () => window.clearInterval(timer);
  }, [isProcessing]);
  const timeLabel = (seconds: number) => seconds < 60 ? `${Math.ceil(seconds)} sec` : `${Math.floor(seconds / 60)} min ${Math.ceil(seconds % 60)} sec`;

  const [processingComplete, setProcessingComplete] =
    useState(false);

  const [outputPaths, setOutputPaths] = useState<string[]>(
    [],
  );
  const [outputSocialCaptions, setOutputSocialCaptions] = useState<string[]>([]);
  const [copiedCaptionIndex, setCopiedCaptionIndex] = useState<number | null>(null);

  const [errorMessage, setErrorMessage] = useState("");
  const [generationError, setGenerationError] = useState("");
  const [failedClips, setFailedClips] = useState(0);
  const [generationWarnings, setGenerationWarnings] = useState<string[]>([]);
  const [showGallery, setShowGallery] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const showAppearance = Boolean(videoPath) && !showImport;
  const [outputKind, setOutputKind] = useState<"clips" | "caption">("clips");
  const activeProcessingStages = processingStages;
  const [playingClip, setPlayingClip] = useState<number | null>(
    null,
  );

  const [selectedClips, setSelectedClips] = useState<Set<number>>(
    new Set(),
  );

  const [isExporting, setIsExporting] = useState(false);

  // ----------------------------------------------------------
  const [workspacePage, setWorkspacePage] = useState<WorkspacePage>("auto-clipping");
  const [historyRecords, setHistoryRecords] = useState<GenerationRecord[]>(() => readStoredHistory());
  const [defaultFormat, setDefaultFormat] = useState<Format>(() => {
    try {
      const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
      const saved = raw ? JSON.parse(raw).defaultFormat : "1:1";
      return ["1:1", "16:9", "9:16"].includes(saved) ? saved as Format : "1:1";
    } catch {
      return "1:1";
    }
  });
  const [defaultClipCount, setDefaultClipCount] = useState(() => {
    try {
      const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
      const value = Number(raw ? JSON.parse(raw).defaultClipCount : 5);
      return Number.isFinite(value) ? Math.min(10, Math.max(1, Math.round(value))) : 5;
    } catch {
      return 5;
    }
  });
  const [welcomeTitle, setWelcomeTitle] = useState(() => {
    try {
      const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
      const value = raw ? JSON.parse(raw).welcomeTitle : "";
      return typeof value === "string" && value.trim() ? value : "Welcome to Snip AI";
    } catch {
      return "Welcome to Snip AI";
    }
  });

  const [welcomeSubtitle, setWelcomeSubtitle] = useState(() => {
    try {
      const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
      const value = raw ? JSON.parse(raw).welcomeSubtitle : "";
      return typeof value === "string" && value.trim() ? value : "Ready to create your next clips?";
    } catch {
      return "Ready to create your next clips?";
    }
  });

  const [showWelcome, setShowWelcome] = useState(false);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listen<string>("pipeline-progress", (event) => {
      const message = event.payload.trim();
      if (!message) return;
      if (message.startsWith("SNIP_LIVE_BATCH:")) {
        const batch = JSON.parse(message.slice("SNIP_LIVE_BATCH:".length));
        liveBatchActive.current = true;
        const elapsed = (performance.now() - processingStarted.current) / 1000;
        setProcessingStage(2);
        setProcessingProgress(previous => Math.max(previous, 8 + Math.round(85 * batch.attempt / batch.total)));
        setEstimatedFinish(batch.attempt > 0 ? elapsed + (batch.total - batch.attempt) * elapsed / batch.attempt : null);
        setProcessingDetail(`Live moment ${batch.moment} · ${batch.completed}/${batch.requested} clips ready`);
        return;
      }
      if (liveBatchActive.current) return;
      const scan = message.match(/^SNIP_PROGRESSIVE: section (\d+)\/(\d+), .*?, (\d+)\/\d+ clips found$/);
      if (scan) {
        const found = Number(scan[3]);
        const total = Number(scan[2]);
        const elapsed = (performance.now() - processingStarted.current) / 1000;
        if (found > 0) {
          setEstimatedFinish(elapsed * total / found + total * 20);
        } else {
          setEstimatedFinish(previous => Math.max(previous ?? 0, elapsed + total * 40));
        }
        setProcessingStage(1);
        setProcessingDetail(`Scanning section ${scan[1]} of ${scan[2]} · ${scan[3]} clips found`);
        setProcessingProgress(10 + Math.round(30 * Number(scan[3]) / Number(scan[2])));
        return;
      }
      const batch = captionBatchProgress(message);
      if (batch) {
        if (batch.etaSeconds !== null) {
          setEstimatedFinish((performance.now() - processingStarted.current) / 1000 + batch.etaSeconds);
        }
        setCaptionBatch(batch);
        setProcessingStage(previous => Math.max(previous, 4));
        setProcessingProgress(previous => Math.max(previous, Math.round(batch.percent)));
        setProcessingDetail(`Applying captions · ${batch.completed} of ${batch.total} clips ready · Clip ${batch.current}: ${Math.round(batch.fraction * 100)}%`);
        return;
      }
      const renderFrame = message.match(/^\[RENDER_PROGRESS\].*clip_(\d+).*frame=(\d+)/);
      const planned = message.match(/^SNIP_PROGRESSIVE_SUMMARY:\s*(\d+)\/\d+ clips/);
      if (planned) {
        renderClipCount.current = Number(planned[1]);
        renderStartedAt.current = performance.now();
        setEstimatedFinish((renderStartedAt.current - processingStarted.current) / 1000 + renderClipCount.current * 20);
      }
      const renderedClip = message.match(/^\[OK\] Clip (\d+)/);
      if (renderedClip && renderStartedAt.current !== null) {
        renderedClipIds.current.add(renderedClip[1]);
        const completed = renderedClipIds.current.size;
        const elapsed = (performance.now() - processingStarted.current) / 1000;
        const renderElapsed = (performance.now() - renderStartedAt.current) / 1000;
        setEstimatedFinish(elapsed + Math.max(0, renderClipCount.current - completed) * renderElapsed / completed);
      }
      setProcessingDetail(renderFrame ? `Applying captions to clip ${Number(renderFrame[1])} · ${Number(renderFrame[2])} frames rendered` : message);
      const stage = pipelineStageFromLine(message);
      if(stage !== null){setProcessingStage(previous=>Math.max(previous,stage));setProcessingProgress(previous=>Math.max(previous,[0,10,40,60,75,95][stage]));}
    }).then((stop) => { unlisten = stop; });
    return () => unlisten?.();
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(historyRecords.slice(0, 30)));
    } catch (error) {
      console.warn("Could not save Snip AI history:", error);
    }
  }, [historyRecords]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({
        defaultFormat,
        defaultClipCount,
        welcomeTitle,
        welcomeSubtitle,
      }));
    } catch (error) {
      console.warn("Could not save Snip AI settings:", error);
    }
  }, [defaultFormat, defaultClipCount, welcomeTitle, welcomeSubtitle]);

  const selectedTemplate =
    CAPTION_STYLES.find(
      (item) => item.name === template,
    ) ?? CAPTION_STYLES[0];

  // ----------------------------------------------------------
  const navigateTo = (page: WorkspacePage) => {
    if (isProcessing) return;
    if (showGallery && !canLeavePreview()) return;
    setShowGallery(false);
    setProcessingComplete(false);
    setWorkspacePage(page);
    setPlayingClip(null);
  };

  const openHistoryRecord = (record: GenerationRecord) => {
    if (!record.paths.length) return;
    setOutputPaths(record.paths);
    setOutputSocialCaptions(record.socialCaptions ?? []);
    setVideoName(record.videoName);
    setFormat(record.format);
    setTemplate(
      isCaptionThemeName(record.template) && (!freePlan || !isTypographyCaption(record.template))
        ? record.template
        : "pop",
    );
    setOutputKind(record.kind === "caption" ? "caption" : "clips");
    setWorkspacePage("auto-clipping");
    setShowGallery(true);
    setEditingClip(record.paths[0]);
    setEditorDirty(false);
    setProcessingComplete(false);
    setPlayingClip(null);
    setSelectedClips(new Set(record.paths.map((_, index) => index)));
  };

  const copySocialCaption = async (index: number) => {
    const caption = outputSocialCaptions[index];
    if (!caption) return;
    try {
      await navigator.clipboard.writeText(caption);
      setCopiedCaptionIndex(index);
      window.setTimeout(() => setCopiedCaptionIndex((current) => current === index ? null : current), 1600);
    } catch (error) {
      console.error("Could not copy clip caption:", error);
    }
  };

  const openHistoryFolder = async (paths: string[]) => {
    if (!paths.length) return;
    try {
      const firstPath = paths[0];
      const lastSlash = Math.max(firstPath.lastIndexOf("/"), firstPath.lastIndexOf("\\"));
      const folderPath = lastSlash > 0 ? firstPath.substring(0, lastSlash) : firstPath;
      await openPath(folderPath);
    } catch (error) {
      console.error("Could not open history folder:", error);
    }
  };

  const clearHistory = () => {
    if (!window.confirm('Clear generation history? Your saved video files will stay on this computer.')) return;
    setHistoryRecords([]);
  };

  const selectVideo = (path: string, downloadedFromYoutube = false) => {
    if (!path) {
      return;
    }

    setLiveBoundaries([]);
    if (window.snipaiDesktop && getFileName(path).toLowerCase() === "captured live moments.mp4") {
      void invoke<number[] | null>("read_live_project", { path }).then(boundaries => {
        if (videoPathRef.current !== path || !boundaries?.length) return;
        setLiveBoundaries(boundaries);
        setRequestedClips(boundaries.length);
      }).catch(error => {
        if (videoPathRef.current === path) setErrorMessage(String(error));
      });
    }
    setVideoName(getFileName(path));
    setYoutubeVideoSelected(downloadedFromYoutube);
    videoPathRef.current = path;
    setVideoPath(path);
    setShowImport(false);
    setVideoDuration(0);
    setTrimStart(0);
    setTrimEnd(0);
    setSourceLayers({});
    setSplitRegions([]);
    setYoutubeLink("");
    setProcessingComplete(false);
    setOutputPaths([]);
    setErrorMessage("");
    setGenerationError("");
    setProcessingProgress(0);
    setProcessingStage(0);
    setShowGallery(false);
    setPlayingClip(null);
    setSelectedClips(new Set());
  };

  const handleBrowse = async () => {
    try {
      const selected = await open({
        multiple: false,
        directory: false,
        title: "Choose a video",
        filters: [
          {
            name: "Video",
            extensions: [
              "mp4",
              "mov",
              "mkv",
              "webm",
              "avi",
              "m4v",
              "flv",
            ],
          },
        ],
      });

      if (typeof selected === "string") {
        selectVideo(selected);
      }
    } catch (error) {
      console.error("File picker error:", error);
      window.alert("Could not open the video picker.");
    }
  };

  const handleDrop = (
    event: React.DragEvent<HTMLDivElement>,
  ) => {
    event.preventDefault();
    setDragging(false);

    const file = event.dataTransfer.files?.[0];

    if (!file) {
      return;
    }

    const tauriFile = file as File & {
      path?: string;
    };

    const nativePath = window.snipaiDesktop?.filePath(file) || tauriFile.path;
    if (nativePath) {
      selectVideo(nativePath);
      return;
    }

    window.alert(
      "Drag & drop could not read the local file path. Please use Browse file.",
    );
  };

  const handleYoutubeLink = async (capture = false) => {
    const link = youtubeLink.trim();

    if (!link || isDownloading || downloadInFlightRef.current) {
      return;
    }

    if (
      !link.startsWith("https://www.youtube.com/") &&
      !link.startsWith("https://youtube.com/") &&
      !link.startsWith("https://m.youtube.com/") &&
      !link.startsWith("https://youtu.be/")
    ) {
      setErrorMessage("Please enter a valid YouTube URL.");
      return;
    }

    setErrorMessage("");
    setProcessingComplete(false);
    const previousDownloadPreview = downloadPreview;
    downloadInFlightRef.current = true;
    cancelDownloadRef.current = false;
    setLiveMode(capture);
    setFinishingLive(false);
    setIsDownloading(true);
    setDownloadPreview(null);
    setDownloadProgress({ percent: null, downloadedBytes: 0, totalBytes: null, speed: "", eta: "", stage: "Connecting to YouTube" });

    try {
      type CapturedProject = { path: string; boundaries: number[]; skipped?: number };
      const imported = await invoke<string | CapturedProject>("download_youtube",
        window.snipaiDesktop ? { url: link, autoReplay: true, capture, count: liveCount, seconds: 30 } : { url: link });
      const live = typeof imported === "object" ? imported : null;
      const downloadedPath = typeof imported === "string" ? imported : live?.path;

      if (!downloadedPath) {
        throw new Error("YouTube download finished without returning a file.");
      }

      if (cancelDownloadRef.current) {
        setDownloadPreview(previousDownloadPreview);
        return;
      }
      selectVideo(downloadedPath, true);
      if (live) {
        setLiveBoundaries(live.boundaries);
        setRequestedClips(live.boundaries.length);
        if (live.skipped) setErrorMessage(`Opened ${live.boundaries.length} playable moments. ${live.skipped} incomplete captures were skipped.`);
      }
    } catch (error) {
      setDownloadPreview(previousDownloadPreview);
      const message =
        typeof error === "string"
          ? error
          : error instanceof Error
            ? error.message
            : "Could not download the YouTube video.";

      if (!cancelDownloadRef.current) setErrorMessage(message);
    } finally {
      downloadInFlightRef.current = false;
      cancelDownloadRef.current = false;
      setIsStoppingDownload(false);
      setIsDownloading(false);
      setFinishingLive(false);
      setDownloadProgress({ percent: null, downloadedBytes: 0, totalBytes: null, speed: "", eta: "", stage: "Ready" });
      if (freePlan) void onRefreshPlan?.();
    }
  };

  const cancelYoutubeDownload = async () => {
    if (!downloadInFlightRef.current || cancelDownloadRef.current) return;
    cancelDownloadRef.current = true;
    setIsStoppingDownload(true);
    try {
      await invoke(window.snipaiDesktop ? "cancel_download" : "cancel_processing");
    } catch (error) {
      cancelDownloadRef.current = false;
      setIsStoppingDownload(false);
      setErrorMessage(generationErrorMessage(error));
    }
  };

  const resetVideo = () => {
    setIsDownloading(false);
    setFormat(defaultFormat);
    setRequestedClips(defaultClipCount);
    setWorkspacePage("auto-clipping");
    setVideoName("");
    setYoutubeVideoSelected(false);
    videoPathRef.current = "";
    setVideoPath("");
    setYoutubeLink("");
    setDownloadPreview(null);
    setProcessingComplete(false);
    setOutputPaths([]);
    setErrorMessage("");
    setProcessingProgress(0);
    setProcessingStage(0);
    setShowGallery(false);
    setPlayingClip(null);
  };

  const startProcessing = async (allowReuse = false) => {
  setOutputKind("clips");
  if (isDownloading || downloadInFlightRef.current) {
    return;
  }

  const selectedInputPath = videoPathRef.current;
  if (!selectedInputPath) {
    window.alert(
      "Please select a local video file or paste a YouTube link first.",
    );
    return;
  }

  setErrorMessage("");
  setGenerationError("");
  setFailedClips(0);
  setGenerationWarnings([]);
  cancelRequestedRef.current = false;
  setIsCanceling(false);
  setProcessingDetail("");
  setCaptionBatch(null);
  setProcessingComplete(false);
  setOutputPaths([]);
  setShowGallery(false);
  setPlayingClip(null);
  processingStarted.current = performance.now();
  setElapsedSeconds(0);
  setGenerationTiming(null);
  // Budget the first audio window for each requested clip until measured
  // selection and rendering progress can refine the estimate.
  const firstWindow = Math.max(75, clipDurationSeconds ? clipDurationSeconds + 20 : 0);
  const selectedDuration = (trimEnd || videoDuration) - trimStart;
  const initialScanSeconds = selectedDuration > 0
    ? Math.min(selectedDuration, firstWindow * requestedClips)
    : firstWindow * requestedClips;
  setEstimatedFinish(Math.ceil(12 + initialScanSeconds * 0.55 + requestedClips * 20));
  renderStartedAt.current = null;
  renderClipCount.current = 0;
  liveBatchActive.current = false;
  renderedClipIds.current.clear();
  setIsProcessing(true);

  try {
    // --------------------------------------------------------
    // EXISTING SNIP AI PROCESSING PIPELINE
    // --------------------------------------------------------

    setIsProcessing(true);

    setProcessingStage(0);
    const result = await invoke<GeneratedClipsResult>(
      "create_clips",
      {
        inputPath: selectedInputPath,
        trimStart: trimStart > 0 ? trimStart : null,
        trimEnd: trimEnd > 0 && trimEnd < videoDuration ? trimEnd : null,
        sourceLayers,
        postTemplate,
        splitRegions: splitEnabled && splitRegions.length === 2 ? splitRegions : null,
        format,
        requestedClips,
        allowReuse,
        clipDurationSeconds: clipDurationSeconds || null,
        captionTemplate: template,
        differentCaptions,
        audioLanguage,
        captionOverrides: "{}",
        autoScreenText,
        logoPath: generationLogoEnabled ? generationLogo || null : null,
      },
    );

    if (!result?.paths?.length) {
      throw new Error(
        "The pipeline finished without generating any valid clips.",
      );
    }
    setGenerationTiming({ firstClip: result.paths[0], seconds: Math.round((performance.now() - processingStarted.current) / 1000) });

    setOutputKind("clips");
    setOutputPaths(result.paths);
    setFailedClips(result.failedClips ?? 0);
    setGenerationWarnings(result.warnings ?? []);
    setSelectedClips(new Set(result.paths.map((_, index) => index)));
    setOutputSocialCaptions(result.social_captions ?? []);

    setProcessingStage(5);
    setProcessingProgress(100);

    setHistoryRecords((previous) => [
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        createdAt: new Date().toISOString(),
        videoName: videoName || "Untitled video",
        format,
        template,
        clipCount: result.paths.length,
        paths: result.paths,
        socialCaptions: result.social_captions ?? [],
        kind: "clips" as const,
      },
      ...previous.filter(
        (item) =>
          item.paths.join("|") !== result.paths.join("|"),
      ),
    ].slice(0, 30));

    setIsProcessing(false);
    setProcessingComplete(true);
  } catch (error) {
    if (cancelRequestedRef.current) {
      setIsProcessing(false);
      setIsCanceling(false);
      setProcessingProgress(0);
      setProcessingStage(0);
      setProcessingDetail("Processing canceled.");
      cancelRequestedRef.current = false;
      return;
    }
    console.error(
      "Clip generation error:",
      error,
    );

    const message =
      typeof error === "string"
        ? error
        : error instanceof Error
          ? error.message
          : "Something went wrong while generating the clips.";

    setGenerationError(generationErrorMessage(message));
    setIsProcessing(false);
    setProcessingProgress(0);
    setProcessingStage(0);
  } finally {
    if (freePlan) void onRefreshPlan?.();
  }
};;

  const cancelCurrentProcessing = async () => {
    if (isCanceling) return;
    cancelRequestedRef.current = true;
    setIsCanceling(true);
    setProcessingDetail("Stopping the current job…");
    try {
      await invoke("cancel_processing");
    } catch (error) {
      const message = typeof error === "string" ? error : error instanceof Error ? error.message : "Could not stop the current job.";
      setErrorMessage(message);
      cancelRequestedRef.current = false;
      setIsCanceling(false);
    }
  };

  const openClipsFolder = async () => {
    if (outputPaths.length === 0) {
      return;
    }

    try {
      const firstPath = outputPaths[0];

      const lastSlash = Math.max(
        firstPath.lastIndexOf("/"),
        firstPath.lastIndexOf("\\"),
      );

      const folderPath =
        lastSlash > 0
          ? firstPath.substring(0, lastSlash)
          : firstPath;

      await openPath(folderPath);
    } catch (error) {
      console.error(
        "Could not open clips folder:",
        error,
      );
    }
  };

  const openGallery = () => {
    if (outputPaths.length === 0) {
      return;
    }

    setProcessingComplete(false);
    setShowGallery(true);
    setEditingClip(current => current && outputPaths.includes(current) ? current : outputPaths[0]);
    setEditorDirty(false);
    setPlayingClip(null);
  };

  function canLeavePreview() {
    return !editorBusy && !isExporting && (!editorDirty || window.confirm("Discard unsaved changes to this clip?"));
  }

  const openSetupPage = (page: "import" | "appearance") => {
    if (isDownloading || isProcessing || (showGallery && !canLeavePreview())) return;
    setShowImport(page === "import");
    setShowGallery(false);
    setEditorDirty(false);
    setPlayingClip(null);
  };


  const toggleClipSelection = (index: number) => {
    setSelectedClips((previous) => {
      const next = new Set(previous);

      if (next.has(index)) {
        next.delete(index);
      } else {
        next.add(index);
      }

      return next;
    });
  };

  const clearClipSelection = () => {
    setSelectedClips(new Set());
  };

  const exportSelectedClips = async () => {
    if(editorDirty || editorBusy) { window.alert("Save Changes in the editor before exporting."); return; }
    const selectedPaths = outputPaths.filter((_, index) =>
      selectedClips.has(index),
    );

    if (selectedPaths.length === 0) {
      return;
    }

    try {
      setIsExporting(true);

      const destination = await open({
        directory: true,
        multiple: false,
        title: "Choose export folder",
      });

      if (typeof destination !== "string" || !destination) {
        return;
      }

      if (!window.snipaiDesktop) {
        await invoke("export_clips", { inputPaths: selectedPaths, destinationDir: destination });
        window.alert(`${selectedPaths.length} clips exported successfully.`);
        return;
      }
      const result = await invoke<{ exported: string[]; failed: { index: number; name: string; error: string }[] }>(
        "export_clips_detailed", { inputPaths: selectedPaths, destinationDir: destination });
      if (result.failed.length) {
        const selectedIndices = outputPaths.flatMap((_, index) => selectedClips.has(index) ? [index] : []);
        setSelectedClips(new Set(result.failed.map(item => selectedIndices[item.index])));
        window.alert([
          `Exported ${result.exported.length} of ${selectedPaths.length} clips. Clips that failed are selected for retry.`,
          ...result.failed.map(item => `${item.name} — ${item.error}`),
        ].join("\n"));
      } else window.alert(`${result.exported.length} clips exported successfully.`);
    } catch (error) {
      window.alert(error instanceof Error ? error.message : String(error));
    } finally {
      setIsExporting(false);
    }
  };

  const showAllClips = () => { if(!editorDirty || window.confirm("Discard unsaved changes?")){setEditingClip(null);setEditorDirty(false);} };

  const handleVideoPlay = (index: number) => {
    setPlayingClip(index);
  };

  const handleVideoPause = () => {
    setPlayingClip(null);
  };

  const createAnother = () => {
    if (showGallery && !canLeavePreview()) return;
    resetVideo();
  };

  const workflowPage = showGallery ? "preview" : showAppearance ? "appearance" : "import";
  const workflowBusy = isDownloading || isProcessing || editorBusy || isExporting;
  const workflowFilename = showGallery ? videoName : videoPath ? getFileName(videoPath) : "";
  const transferDetails = [
    downloadProgress.downloadedBytes > 0 && `${(downloadProgress.downloadedBytes / 1048576).toFixed(1)} MB` +
      (downloadProgress.totalBytes ? ` / ${(downloadProgress.totalBytes / 1048576).toFixed(1)} MB` : ""),
    downloadProgress.speed && !/^(NA|N\/A|UNKNOWN)$/i.test(downloadProgress.speed) && downloadProgress.speed,
    downloadProgress.percent === 100 ? "Finalizing video and audio…" :
      downloadProgress.eta && !/^(NA|N\/A|UNKNOWN)$/i.test(downloadProgress.eta) && `ETA ${downloadProgress.eta}`,
  ].filter(Boolean);
  const editableClip = freePlan ? null : editingClip;
  const workflowBar = (
    <div className="clip-workflow-bar">
      <nav className="clip-workflow-nav" aria-label="Clip workflow">
        <button type="button" aria-current={workflowPage === "import" ? "step" : undefined}
          disabled={workflowBusy} onClick={() => openSetupPage("import")}><Link2 size={15} />Import</button>
        <button type="button" aria-current={workflowPage === "appearance" ? "step" : undefined}
          title={!videoPath ? "Import a video first" : undefined} disabled={workflowBusy || !videoPath}
          onClick={() => openSetupPage("appearance")}><LayoutTemplate size={15} />Appearance</button>
        <button type="button" aria-current={workflowPage === "preview" ? "step" : undefined}
          title={!outputPaths.length ? "Generate clips to open Preview" : undefined} disabled={workflowBusy || !outputPaths.length}
          onClick={() => { if (!showGallery) openGallery(); }}><Film size={15} />Preview</button>
        {showGallery && <button type="button" disabled={workflowBusy} onClick={createAnother}>
          <Sparkles size={15} />Generate another
        </button>}
      </nav>
      {workflowFilename && <div className="clip-workflow-source">
        <Check size={16} aria-hidden="true" />
        <strong>{showGallery ? "Output ready" : youtubeVideoSelected ? "Downloaded · selected" : "Video ready"}</strong>
        <span title={workflowFilename}>{workflowFilename}</span>
        {showAppearance && youtubeVideoSelected && downloadPreview?.thumbnail && <img
          src={downloadPreview.thumbnail} alt="" onError={event => { event.currentTarget.hidden = true; }} />}
      </div>}
    </div>
  );

  return (
    <>
      <ErrorModal message={errorMessage} onDismiss={()=>setErrorMessage('')} onPickVideo={()=>{resetVideo();void handleBrowse();}}/>
      <div className="app-shell">
      <aside className="sidebar" style={{ width: 76, minWidth: 76, maxWidth: 76, flex: "0 0 76px" }}>
        <div className="brand">
          <div className="brand-mark">
            <img src={`${import.meta.env.BASE_URL}snip-logo-mark.png`} alt="" />
          </div>

          <span className="brand-wordmark">Snip <b>AI</b></span>
        </div>

        <div className="sidebar-section">
          <p className="section-label">
            WORKSPACE
          </p>

          <button type="button" aria-label="Auto Clipping" aria-current={workspacePage==='auto-clipping'?'page':undefined} className={`nav-item ${workspacePage === "auto-clipping" ? "active" : ""}`} onClick={() => navigateTo("auto-clipping")}>
            <Clapperboard size={18} /><span>Auto Clipping</span>
          </button>

          <button type="button" aria-label="History" aria-current={workspacePage==='history'?'page':undefined} className={`nav-item ${workspacePage === "history" ? "active" : ""}`} onClick={() => navigateTo("history")}>
            <HistoryIcon size={18} />
            <span>History</span>
          </button>
        </div>

        <div className="sidebar-bottom">
          <div className="sidebar-license-tag"><ShieldCheck size={14}/><span>{freePlan ? "Free workspace" : "Lifetime workspace"}</span></div>
          <ReportIssueButton onError={setErrorMessage}/>
          <button type="button" aria-label="Settings" aria-current={workspacePage==='settings'?'page':undefined} className={`nav-item ${workspacePage === "settings" ? "active" : ""}`} onClick={() => navigateTo("settings")}>
            <Settings size={18} />
            <span>Settings</span>
          </button>
          {freePlan ? <button type="button" className="nav-item free-plan-button" aria-label={UPGRADE_LABEL} title={UPGRADE_LABEL} onClick={onUpgrade}><LockKeyhole size={18}/><span>Upgrade</span></button> : <DeviceLogout disabled={isProcessing || isDownloading || editorBusy || editorDirty}/>}
        </div>
      </aside>

      <main className="main-content" style={{ width: "calc(100% - 76px)", minWidth: 0 }}>
        {showGallery ? (
          <section className="gallery-view">
            {workflowBar}
            <header className="gallery-header">
              <h1>{outputKind === "caption" ? "Your captioned video is ready." : "Your clips are ready."}</h1>
              {generationTiming && generationTiming.firstClip === outputPaths[0] &&
                <p className="gallery-generation-timing">Generated in {timeLabel(generationTiming.seconds)}</p>}
              {freePlan && <button type="button" className="ghost-page-button" onClick={onUpgrade}>
                <LockKeyhole size={14} /> Preview editor · {UPGRADE_LABEL}
              </button>}
            </header>

            <div className={`preview-edit-workspace ${editableClip ? 'is-editing' : 'is-overview'}`}>
            <nav className="preview-clip-selector" aria-label={freePlan ? "Clips" : "Choose clip to edit"}><div className="preview-list-heading">YOUR CLIPS <span>{outputPaths.length}</span></div>{editableClip && <button type="button" className="ghost-page-button preview-show-all" onClick={showAllClips} disabled={editorBusy}>Show all clips</button>}{outputPaths.map((path,index) => <div className={`preview-clip-item ${editableClip === path ? 'selected' : ''}`} key={path}><button disabled={editorBusy} aria-current={editableClip === path ? 'true' : undefined} onClick={() => { if (freePlan) { onUpgrade?.(); return; } if(editorDirty && !window.confirm("Discard unsaved changes and switch clips?")) return; setEditingClip(path); setEditorDirty(false); }}><b>{String(index+1).padStart(2,'0')}</b><span><strong>Clip {index+1}</strong><small>{outputSocialCaptions[index] || (freePlan ? 'Editor locked' : 'Preview & edit')}</small></span></button><input type="checkbox" aria-label={`Include clip ${index+1} in export`} checked={selectedClips.has(index)} disabled={isExporting || editorBusy} onChange={() => toggleClipSelection(index)}/></div>)}</nav>
            {editableClip && <ClipEditor embedded path={editableClip} theme={template} typographyLocked={Boolean(freePlan)} onUpgrade={onUpgrade} onDirtyChange={setEditorDirty} onBusyChange={setEditorBusy} onClose={showAllClips} onSaved={(nextPath) => { const previous = editableClip; setOutputPaths(current => current.map(path => path === previous ? nextPath : path)); setHistoryRecords(current => current.map(record => ({ ...record, paths: record.paths.map(path => path === previous ? nextPath : path) }))); setEditingClip(nextPath); setEditorDirty(false); }} />}
            {editorDirty && <p className="preview-unsaved" role="status">Unsaved changes — Save Changes before exporting.</p>}
            <div className="gallery-grid" role="region" aria-label="All clip previews" tabIndex={editableClip ? -1 : 0} style={editableClip ? {display:"none"} : undefined}>
              {outputPaths.map(
                (path, index) => {
                  return (
                    <article
                      className={`clip-card ${
                        playingClip === index
                          ? "playing"
                          : ""
                      } ${
                        selectedClips.has(index)
                          ? "selected"
                          : ""
                      }`}
                      key={path}
                    >
                      <div className="clip-preview">
                        <LocalVideoPreview
                          path={path}
                          index={index}
                          onPlay={() =>
                            handleVideoPlay(index)
                          }
                          onPause={() =>
                            handleVideoPause()
                          }
                        />

                        <button
                          type="button"
                          className={`clip-select-control ${
                            selectedClips.has(index)
                              ? "selected"
                              : ""
                          }`}
                          onClick={(event) => {
                            event.stopPropagation();
                            toggleClipSelection(index);
                          }}
                          aria-label={`${
                            selectedClips.has(index)
                              ? "Deselect"
                              : "Select"
                          } clip ${index + 1}`}
                          title={
                            selectedClips.has(index)
                              ? "Deselect clip"
                              : "Select clip"
                          }
                        >
                          {selectedClips.has(index) && (
                            <Check size={12} />
                          )}
                        </button>

                        <div className="clip-number">
                          CLIP{" "}
                          {String(index + 1).padStart(
                            2,
                            "0",
                          )}
                        </div>

                      </div>

                      <div className="clip-card-footer">
                        <div className="clip-card-footer-content">
                          {outputKind === "clips" && outputSocialCaptions[index] && (
                            <div className="clip-social-caption">
                              <p title={outputSocialCaptions[index]}>{outputSocialCaptions[index]}</p>
                              <button
                                type="button"
                                className={`clip-copy-caption-button ${copiedCaptionIndex === index ? "copied" : ""}`}
                                onClick={() => void copySocialCaption(index)}
                                aria-label={copiedCaptionIndex === index ? "Caption copied" : `Copy caption for clip ${index + 1}`}
                                title={copiedCaptionIndex === index ? "Copied" : "Copy caption"}
                              >
                                {copiedCaptionIndex === index ? <Check size={13} /> : <Copy size={13} />}
                              </button>
                            </div>
                          )}

                          <div className="clip-card-footer-meta">
                            <span>{selectedTemplate.name}</span>
                            <button type="button" className="snip-editor-launch" onClick={() => freePlan ? onUpgrade?.() : setEditingClip(path)}>{freePlan ? <><LockKeyhole size={13} /> {UPGRADE_LABEL}</> : "Edit clip"}</button>
                          </div>
                        </div>

                        <button
                          className="clip-folder-button"
                          onClick={
                            openClipsFolder
                          }
                          title="Open output folder"
                        >
                          <ExternalLink
                            size={14}
                          />
                        </button>
                      </div>
                    </article>
                  );
                },
              )}
            </div>

            </div>
            <div className="gallery-export-bar">
              <div className="gallery-export-info">
                <div className="gallery-export-icon">
                  <Film size={17} />
                </div>

                <div>
                  <strong>
                    {selectedClips.size ===
                    outputPaths.length
                      ? "All clips selected"
                      : `${selectedClips.size} clip${
                          selectedClips.size === 1
                            ? ""
                            : "s"
                        } selected`}
                  </strong>

                  <span>
                    Choose where to save your generated clips
                  </span>
                </div>
              </div>

              <div className="gallery-export-actions">
                <button
                  className="gallery-export-clear"
                  onClick={clearClipSelection}
                  disabled={
                    selectedClips.size === 0 ||
                    isExporting
                  }
                >
                  Clear selection
                </button>

                <button
                  className="gallery-export-button"
                  onClick={exportSelectedClips}
                  disabled={
                    selectedClips.size === 0 ||
                    isExporting || editorDirty || editorBusy
                  }
                >
                  {isExporting ? (
                    <>
                      <LoaderCircle
                        size={16}
                        className="button-spinner"
                      />
                      Exporting...
                    </>
                  ) : (
                    <>
                      <ExternalLink size={16} />
                      {selectedClips.size ===
                      outputPaths.length
                        ? "Export all"
                        : `Export ${selectedClips.size} selected`}
                    </>
                  )}
                </button>
              </div>
            </div>
          </section>
        ) : (workspacePage === "auto-clipping" ? (
          <>
            {!showAppearance && workflowBar}
            {!showAppearance && <header className="topbar">
              <div>
                <p className="eyebrow creator-pill"><Sparkles size={13}/> YOUR NEXT POST STARTS HERE</p>

                <h1>
                  Long video.<br/><span className="hero-accent">Short-form magic.</span>
                </h1>

                <p className="subtitle">
                  Find the moments worth posting. Add your video, choose your look, and let Snip AI create the clips.
                </p>
              </div>

              <div className="topbar-actions">
                <button
                  className="icon-button"
                  aria-label="Open recent projects"
                  onClick={()=>navigateTo('history')}
                >
                  <Clock3 size={18} />
                </button>

                <div className="secure-badge">
                  <ShieldCheck size={15} />
                  Local processing
                </div>
              </div>
            </header>}

            <section className={`workspace auto-clipping-workspace ${showAppearance ? "video-loaded" : "video-empty"}`}>
              {showAppearance ? workflowBar : isDownloading ? (
                <section className="transfer-card" data-live={liveMode || undefined}
                  aria-label={liveMode ? "Live capture progress" : "Video download progress"}>
                  <div className="transfer-card-mark" aria-hidden="true">
                    <i /><i /><i />
                    {downloadPreview && <img key={downloadPreview.thumbnail} src={downloadPreview.thumbnail}
                      alt="" onError={event => { event.currentTarget.hidden = true; }} />}
                  </div>
                  <div className="transfer-card-body">
                    {downloadPreview && <strong className="transfer-card-title" title={downloadPreview.title}>{downloadPreview.title}</strong>}
                    <div className="transfer-card-status">
                      <span role="status">{finishingLive ? "Preparing captured moments…" : downloadProgress.stage}</span>
                      {liveMode ? (
                        <span aria-hidden="true">{Math.min(liveCount, downloadProgress.savedMoments ?? 0)}/{liveCount}</span>
                      ) : downloadProgress.percent != null && (
                        <span aria-hidden="true">{Math.round(downloadProgress.percent)}%</span>
                      )}
                    </div>
                    {liveMode ? (
                      <meter aria-label="Live moments saved" min={0} max={liveCount}
                        value={Math.min(liveCount, downloadProgress.savedMoments ?? 0)} />
                    ) : (
                      <progress aria-label="Download progress" max={100} value={downloadProgress.percent ?? undefined} />
                    )}
                    {!liveMode && transferDetails.length > 0 && <small>{transferDetails.join(" · ")}</small>}
                  </div>
                  <div className="transfer-card-actions">
                    {liveMode && (downloadProgress.acceptingMoments || finishingLive) && <>
                      <button type="button" className="ghost-page-button" disabled={!downloadProgress.acceptingMoments || finishingLive || isStoppingDownload}
                        onClick={() => void invoke("save_live_moment").catch(error => setErrorMessage(String(error)))}>Save moment</button>
                      <button type="button" className="primary-small"
                        disabled={!downloadProgress.acceptingMoments || !downloadProgress.savedMoments || finishingLive || isStoppingDownload}
                        onClick={() => {
                          setFinishingLive(true);
                          void invoke<boolean>("finish_live_capture").then(accepted => { if (!accepted) setFinishingLive(false); })
                            .catch(error => { setFinishingLive(false); setErrorMessage(String(error)); });
                        }}>Use captured moments</button>
                    </>}
                    <button type="button" className="ghost-page-button" disabled={isStoppingDownload || finishingLive}
                      onClick={() => void cancelYoutubeDownload()}>
                      {isStoppingDownload ? "Stopping…" : liveMode ? "Cancel capture" : "Cancel download"}
                    </button>
                  </div>
                </section>
              ) : (
                <div className={`drop-zone ${dragging ? "dragging" : ""}`}
                  onDragOver={event => { event.preventDefault(); setDragging(true); }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={handleDrop}>
                  <div className="drop-icon"><Upload size={23} /></div>
                  <h2>Drop your video here</h2>
                  <p>Drag &amp; drop a video file, or paste a YouTube link</p>
                  <div className="upload-inline-row import-source-actions">
                    <div className="youtube-input-wrap">
                      <Link2 size={15} />
                      <input type="text" value={youtubeLink}
                        onChange={event => setYoutubeLink(event.target.value)}
                        onKeyDown={event => { if (event.key === "Enter") void handleYoutubeLink(); }}
                        placeholder="Paste a YouTube link" aria-label="YouTube link" />
                    </div>
                    <span className="upload-or-label">or</span>
                    <button type="button" className="primary-small upload-inline-button" onClick={handleBrowse}>
                      <FolderOpen size={15} />Upload files
                    </button>
                    {window.snipaiDesktop && <button type="button" className="primary-small"
                      disabled={!youtubeLink.trim()} onClick={() => void handleYoutubeLink(true)}>Live capture</button>}
                  </div>
                  {freePlan && <div className="free-link-quota" role="status">{freePlan.remaining} of 10 YouTube links available in 24 hours{freePlan.remaining === 0 && <> · <button type="button" onClick={onUpgrade}>{UPGRADE_LABEL}</button></>}</div>}
                  <div className="upload-note">Processing happens locally on your computer</div>
                </div>
              )}

              {!showAppearance && !isDownloading && (
                <div className="source-empty-state" aria-label="Animation showing one video becoming ten clips and earning opportunities">
                  <div className="clip-flow-graphic" aria-hidden="true">
                    <div className="flow-source-card"><Film size={27} strokeWidth={2.1} /><b>1 VIDEO</b><span className="flow-card-line" /><span className="flow-card-line short" /></div>
                    <div className="flow-motion-trail"><i /><i /><i /></div>
                    <ArrowRight className="flow-arrow" size={26} strokeWidth={2.1} />
                    <div className="flow-clip-grid">{Array.from({ length: 10 }, (_, index) => <span key={index} style={{ animationDelay: `${index * 85}ms` }}><Play size={9} fill="currentColor" /></span>)}</div>
                    <div className="flow-motion-trail"><i /><i /><i /></div>
                    <ArrowRight className="flow-arrow flow-arrow-last" size={26} strokeWidth={2.1} />
                    <div className="flow-earn-card"><BadgeDollarSign size={27} strokeWidth={2.1} /><b>10 CLIPS</b><span>MORE CHANCES TO EARN</span></div>
                    <Sparkles className="flow-sparkle flow-sparkle-one" size={16}/><Sparkles className="flow-sparkle flow-sparkle-two" size={13}/>
                  </div>
                  <strong>1 video. 10 clips. More chances to earn.</strong>
                  <span>Turn one upload into shareable moments for your social channels.</span>
                </div>
              )}

              {showAppearance && <>
              <div id="snip-workspace" className="options-grid appearance-studio">
                <aside className="appearance-media-panel" aria-label="Project media">
                  <div className="appearance-media-heading">
                    <strong>Project media</strong>
                    <button type="button" onClick={() => openSetupPage("import")} disabled={workflowBusy}><Upload size={13} /> Import</button>
                  </div>
                  <div className="appearance-media-list">
                    <button type="button" className="appearance-media-item" onClick={() => { setSetupTool("frame"); setFrameTool("format"); }}
                      title={getFileName(videoPath)}>
                      <span className="appearance-media-icon">{youtubeVideoSelected && downloadPreview?.thumbnail
                        ? <img src={downloadPreview.thumbnail} alt="" onError={event => { event.currentTarget.hidden = true; }} /> : <Film size={17} />}</span>
                      <span><strong>{getFileName(videoPath)}</strong><small>Source video</small></span>
                    </button>
                    {sourceLayers.pip && <button type="button" className="appearance-media-item" onClick={() => { setSetupTool("frame"); setFrameTool("pip"); }}>
                      <span className="appearance-media-icon"><LayoutTemplate size={17} /></span><span><strong>Picture in picture</strong><small>Source video</small></span>
                    </button>}
                    {sourceLayers.overlay && <button type="button" className="appearance-media-item" onClick={() => { setSetupTool("frame"); setFrameTool("overlay"); }}
                      title={getFileName(sourceLayers.overlay.src)}>
                      <span className="appearance-media-icon"><ImagePlus size={17} /></span><span><strong>{getFileName(sourceLayers.overlay.src)}</strong><small>Video overlay</small></span>
                    </button>}
                    {sourceLayers.audio?.map(layer => <button key={layer.id} type="button" className="appearance-media-item" onClick={() => setSetupTool("audio")}
                      title={getFileName(layer.src)}>
                      <span className="appearance-media-icon"><FileVideo size={17} /></span><span><strong>{getFileName(layer.src)}</strong><small>Audio</small></span>
                    </button>)}
                    {generationLogoEnabled && generationLogo && <button type="button" className="appearance-media-item" onClick={() => setSetupTool("logo")}
                      title={getFileName(generationLogo)}>
                      <span className="appearance-media-icon"><img src={convertFileSrc(generationLogo)} alt="" /></span>
                      <span><strong>{getFileName(generationLogo)}</strong><small>Logo</small></span>
                    </button>}
                  </div>
                </aside>
                <div className="option-card setup-tool-panel" data-tool={setupTool}>
                  <nav className="appearance-tool-selector" aria-label="Video tools">{([
                    {id:'frame',label:'Frame',Icon:LayoutTemplate},
                    {id:'audio',label:'Audio',Icon:FileVideo},
                    {id:'transcript',label:'Clip length',Icon:Captions},
                    {id:'text',label:'Text',Icon:Type},
                    {id:'logo',label:'Logo',Icon:ImagePlus},
                    {id:'captions',label:'Captions',Icon:Captions},
                    {id:'templates',label:'Templates',Icon:LayoutTemplate},
                  ] as const).map(({id,label,Icon})=><button key={id} type="button" aria-controls="appearance-tool-controls" aria-pressed={setupTool===id} onClick={()=>setSetupTool(id)}><Icon size={14}/><span>{label}</span></button>)}</nav>
                  <div id="appearance-tool-controls" className="setup-tool-content">
                  {setupTool !== "captions" && <div className="setup-tool-panel-header">
                    <span>{setupTool === "templates" ? "Templates" : `${{frame:'Frame',audio:'Audio',transcript:'Clip length',text:'Text',logo:'Logo'}[setupTool]} settings`}</span>
                  </div>}
                  {setupTool==='frame' && <><div className="option-heading">
                    <div>
                      <span className="option-title">
                        Video format
                      </span>

                      <span className="option-description">
                        Choose your final frame
                      </span>
                    </div>
                  </div>

                  <div className="format-options frame-mode-options" role="group" aria-label="Frame options">
                    {(
                      ["1:1", "16:9", "9:16"] as Format[]
                    ).map((item) => (
                      <button
                        key={item}
                        type="button"
                        aria-pressed={frameTool === "format" && format === item && !splitEnabled}
                        className={`format-button ${
                          frameTool === "format" && format === item && !splitEnabled
                            ? "selected"
                            : ""
                        }`}
                        onClick={() => { setFrameTool("format"); setSplitEnabled(false); setFormat(item); }}
                      >
                        <div
                          className={`format-preview format-${item.replace(
                            ":",
                            "-",
                          )}`}
                        >
                          <span />
                        </div>

                        <span>{item === "9:16" ? "9:16 · Fill" : item}</span>
                        {frameTool === "format" && format === item && !splitEnabled && <Check className="format-selected-check" size={14} strokeWidth={2.7} aria-hidden="true" />}
                      </button>
                    ))}
                    {([{ id: "split", label: "Split screen", Icon: LayoutTemplate }, { id: "pip", label: "PiP", Icon: Film }, { id: "overlay", label: "Overlay", Icon: ImagePlus }] as const).map(({ id, label, Icon }) =>
                      <button key={id} className="frame-settings-button" type="button" aria-pressed={frameTool === id}
                        onClick={() => setFrameTool(id)}><Icon size={14} />{label}</button>
                    )}
                  </div>
                  {frameTool !== "format" && <h3 className="frame-mode-heading">{{ split: "Split screen", pip: "PiP", overlay: "Overlay" }[frameTool]} settings</h3>}
                  </>}
                  {setupTool==='audio' && <AudioLanguagePicker value={audioLanguage} onChange={setAudioLanguage} />}
                  {setupTool === "templates" && <PostTemplateSettings value={postTemplate} onChange={setPostTemplate} disabled={isProcessing} />}
                  <div className="appearance-layer-host" ref={setSourceControlsHost} hidden={!sourceLayerTool} />
                  {setupTool==='frame' && frameTool==='split' && <label className={`split-toggle split-system-toggle ${splitEnabled?'is-enabled':''}`}><span className="split-system-icon" aria-hidden="true"><LayoutTemplate size={18}/></span><span className="split-system-copy"><strong>Split screen</strong><small>Dual frame · 9:16</small></span><span className="split-system-state" aria-hidden="true">{splitEnabled?'ON':'OFF'}</span><input aria-label="Split screen" role="switch" type="checkbox" disabled={isProcessing} checked={splitEnabled} onChange={e=>{setSplitEnabled(e.target.checked);if(e.target.checked)setFormat('9:16')}}/></label>}
                  {splitEnabled && setupTool === "frame" && frameTool === "split" && <p className="split-frame-hint">Drag a box to move it, or drag a corner to resize it.</p>}
                  {setupTool==='transcript' && <label className="clip-length-picker"><span>Clip length <small>For each clip</small></span><select aria-label="Clip length" value={[0,15,30,45,60,90].includes(clipDurationSeconds) ? clipDurationSeconds : 'custom'} disabled={isProcessing} onChange={event=>setClipDurationSeconds(event.target.value === 'custom' ? 20 : Number(event.target.value))}><option value="0">Auto · natural moments</option>{[15,30,45,60,90].map(seconds=><option key={seconds} value={seconds}>{seconds} seconds</option>)}<option value="custom">Custom length…</option></select>{![0,15,30,45,60,90].includes(clipDurationSeconds) && <input type="number" aria-label="Custom clip length in seconds" min="10" max="120" step="1" value={clipDurationSeconds} onChange={event=>setClipDurationSeconds(Number(event.target.value))}/>}<p>{clipDurationSeconds ? `AI selects moments for ${clipDurationSeconds}-second clips.` : 'AI chooses the best start and end for each moment.'}</p></label>}
                  {(setupTool === 'text' || setupTool === 'logo') && <div className="generation-overlays">
                    {setupTool === 'text' && <div className="generation-addon futuristic-addon">
                      <label className={`split-toggle split-system-toggle ${autoScreenText?'is-enabled':''}`}><span className="split-system-icon" aria-hidden="true"><Type size={18}/></span><span className="split-system-copy"><strong>On-screen text</strong><small>Auto heading for each clip</small></span><span className="split-system-state" aria-hidden="true">{autoScreenText?'ON':'OFF'}</span><input aria-label="Auto on-screen text" type="checkbox" role="switch" checked={autoScreenText} disabled={isProcessing} onChange={event=>setAutoScreenText(event.target.checked)}/></label>
                    </div>}
                    {setupTool === 'logo' && <div className="generation-addon futuristic-addon">
                      <label className={`split-toggle split-system-toggle ${generationLogoEnabled?'is-enabled':''}`}><span className="split-system-icon" aria-hidden="true"><ImagePlus size={18}/></span><span className="split-system-copy"><strong>Add logo</strong><small>Your brand on every clip</small></span><span className="split-system-state" aria-hidden="true">{generationLogoEnabled?'ON':'OFF'}</span><input aria-label="Add logo" type="checkbox" role="switch" checked={generationLogoEnabled} disabled={isProcessing} onChange={event=>setGenerationLogoEnabled(event.target.checked)}/></label>
                      <button className="logo-system-upload" type="button" disabled={isProcessing} onClick={async()=>{try{const path=await open({filters:[{name:'Logo image',extensions:['png','jpg','jpeg','webp']}]});if(typeof path==='string'){setGenerationLogo(path);setGenerationLogoEnabled(true);}}catch(reason){setErrorMessage(String(reason));}}}><span className="split-system-icon" aria-hidden="true"><Upload size={17}/></span><span><strong>{generationLogo?'Replace image':'Add file'}</strong><small>PNG · JPG · WebP</small></span><ImagePlus size={15} aria-hidden="true"/></button>
                      {generationLogo && <div className="generation-logo-file"><img src={convertFileSrc(generationLogo)} alt="Selected logo"/><span>{generationLogo.split(/[\\/]/).pop()}</span><button type="button" disabled={isProcessing} aria-label="Remove selected logo" onClick={()=>{setGenerationLogo('');setGenerationLogoEnabled(false);}}><X size={12}/></button></div>}
                    </div>}
                  </div>}
                  {setupTool === "captions" && <div className="caption-card remotion-caption-card appearance-caption-library">
                  <div className="option-heading">
                    <div>
                      <span className="option-title">Captions</span>
                      <span className="option-description">Scroll and select a caption style</span>
                    </div>
                    <div className="selected-template-name">{selectedTemplate.label}</div>
                  </div>
                  <div className="remotion-create-template-carousel">
                    <div className="remotion-create-template-track">
                      {CAPTION_STYLES.map((item) => {
                        const locked = Boolean(freePlan) && isTypographyCaption(item.name);
                        return (
                        <button
                          key={item.name}
                          type="button"
                          className={`remotion-create-template-card ${template === item.name ? "selected" : ""}`}
                          aria-label={locked ? `${item.label} · ${UPGRADE_LABEL}` : undefined}
                          onClick={() => locked ? onUpgrade?.() : setTemplate(item.name)}
                        >
                          <div className="remotion-create-template-preview">
                            <Suspense fallback={<span className="caption-preview-loading" />}>
                              <CaptionThemePreview theme={item.name} />
                            </Suspense>
                          </div>
                          <div className="remotion-create-template-footer">
                            <span>{item.label}</span>
                            {locked ? <span className="free-caption-lock"><LockKeyhole size={13}/>{UPGRADE_LABEL}</span> : template === item.name && <span className="template-check"><Check size={10} /></span>}
                          </div>
                        </button>
                        );
                      })}
                    </div>
                  </div>
                </div>}
                  <div className={`generation-hardware-status ${hardwareProfileError ? "has-error" : ""}`} role="status" aria-live="polite">
                    <Cpu size={15} />
                    <div>
                      <strong>{hardwareProfileLoading ? "Checking hardware…" : hardwareProfileError ? "Hardware profile unavailable" : hardwareProfile ? `${transcriptionHardwareLabel(hardwareProfile)} · ${hardwareProfile.video.encoder}` : "Hardware profile unavailable"}</strong>
                      <span>{hardwareProfileLoading ? "Detecting this computer" : hardwareProfileError ? "Will retry before processing" : "CPU processing · bundled runtime"}</span>
                    </div>
                  </div>
                  </div>
                </div>
                <section className="source-player-panel" aria-label="Selected video preview">
                  <div className="appearance-panel-heading"><span title={videoPath}>{videoPath.split(/[\\/]/).pop()}</span><small>Preview</small></div>
                  <PostTemplateFrame value={setupTool === "templates" ? postTemplate : undefined} onEdit={isProcessing ? undefined : setPostTemplate}><SourceTimeline key={videoPath} path={videoPath} duration={videoDuration} boundaries={liveBoundaries}
                    trim={{ start: trimStart, end: trimEnd }} onTrim={range => { setTrimStart(range.start); setTrimEnd(range.end); }}
                    onMetadata={duration => { setVideoDuration(duration); setTrimEnd(old => old > 0 ? Math.min(old, duration) : duration); }}
                    layers={sourceLayers} onLayers={setSourceLayers} disabled={isProcessing} splitEnabled={splitEnabled}
                    tool={sourceLayerTool} setTool={(tool: SourceLayerTool) => {
                      if (tool === "audio") setSetupTool("audio");
                      else { setSetupTool("frame"); setFrameTool(tool); }
                    }} controlsHost={sourceControlsHost} timelineHost={sourceTimelineHost}>
                    {splitEnabled ? <SplitScreen src={convertFileSrc(videoPath)} value={splitRegions} onChange={setSplitRegions}
                      showGuides={setupTool === "frame" && frameTool === "split" && !isProcessing}
                      showControls={setupTool !== "templates" || !postTemplate} /> :
                      <video className="snip-preview-video" src={convertFileSrc(videoPath)} preload="auto" playsInline />}
                  </SourceTimeline></PostTemplateFrame>
                </section>
                <div ref={setSourceTimelineHost} className="source-timeline-panel" hidden={!videoDuration} />
              </div>


              <div className="generation-controls-footer">
              <div className="clip-count-selector">
                <div className="clip-count-header">
                  <div>
                    <strong>Number of clips</strong>
                    <span>Choose how many AI clips to generate</span>
                  </div>

                  <div className="clip-count-value">
                    {requestedClips === -1 ? "All" : requestedClips}
                  </div>
                </div>
                <div className="clip-count-options">
                  {Array.from(
                    { length: 10 },
                    (_, index) => {
                      const count = index + 1;

                      return (
                        <button
                          key={count}
                          type="button"
                          className={
                            requestedClips === count
                              ? "clip-count-button active"
                              : "clip-count-button"
                          }
                          onClick={() =>
                            setRequestedClips(count)
                          }
                          disabled={isProcessing}
                        >
                          {count}
                        </button>
                      );
                    },
                  )}
                </div>
              </div>

              <div className="generate-row">
                <div className="generation-info">
                  <div className="mini-icon">
                    <Sparkles size={15} />
                  </div>

                  <div>
                    <strong>
                      {requestedClips === -1 ? "All detected clips" : `Up to ${requestedClips} clips`}
                    </strong>
                    <span>
                      AI-selected moments
                    </span>
                  </div>
                </div>

                {freePlan && <span id="free-generation-quota" role="status">{freePlan.generationsRemaining} of 10 generations available in 24 hours</span>}

                <button
                  className="generate-button" aria-describedby={freePlan ? "free-generation-quota" : undefined}
                  onClick={() => void startProcessing()}
                  disabled={isProcessing}
                >
                  {isProcessing ? (
                    <>
                      <LoaderCircle
                        size={18}
                        className="button-spinner"
                      />
                      Processing
                    </>
                  ) : (
                    <>
                      <Sparkles size={18} />
                      Generate clips
                    </>
                  )}
                </button>
              </div>
              </div>
              </>}
            </section>

            {showAppearance && <div className="bottom-hint">
              <Play size={13} />
              Your original video stays on
              your computer.
            </div>}
          </>
        ) : workspacePage === "history" ? (
          <HistoryPage
            history={historyRecords}
            onOpenRecord={openHistoryRecord}
            onOpenFolder={openHistoryFolder}
            onClear={clearHistory}
          />
        ) : workspacePage === "settings" ? (
          <SettingsPage
            freePlan={freePlan}
            onUpgrade={onUpgrade}
            defaultFormat={defaultFormat}
            setDefaultFormat={setDefaultFormat}
            defaultClipCount={defaultClipCount}
            setDefaultClipCount={setDefaultClipCount}
            hardwareProfile={hardwareProfile}
            hardwareProfileLoading={hardwareProfileLoading}
            hardwareProfileError={hardwareProfileError}
            onRedetectHardware={() => void refreshHardwareProfile(true)}
            onReset={() => {
              setDefaultFormat("1:1");
              setDefaultClipCount(5);
              setWelcomeTitle("Welcome to Snip AI");
              setWelcomeSubtitle("Ready to create your next clips?");
            }}
          />
        ) : null)}

        {generationError && workspacePage === "auto-clipping" && showAppearance && !showGallery && (
          <GenerationError message={generationError} onReuse={generationError.includes("ASR_NO_UNUSED:") ? () => void startProcessing(true) : undefined} onDismiss={()=>setGenerationError("")} onPickVideo={()=>{
            setGenerationError("");
            resetVideo();
            void handleBrowse();
          }}/>
        )}

        {isProcessing && <RenderProgress
          stages={activeProcessingStages} stage={processingStage} percent={processingProgress}
          elapsed={timeLabel(elapsedSeconds)}
          remaining={processingStage === 5 ? "Finalizing…" : estimatedFinish === null ? "Calculating…" : estimatedFinish > elapsedSeconds
            ? `About ${timeLabel(Math.ceil(estimatedFinish - elapsedSeconds))}` : "Updating estimate…"}
          detail={processingDetail} videoName={videoName} count={requestedClips === -1 ? 0 : requestedClips} format={format}
          batch={captionBatch} stopping={isCanceling} onStop={cancelCurrentProcessing}
        />}

        {processingComplete && <GenerationComplete warnings={generationWarnings} failedClips={failedClips} count={outputPaths.length} format={outputKind === 'caption' ? 'Full video' : format} style={selectedTemplate.label} onCreate={createAnother} onPreview={openGallery}/>}

        {showWelcome && (
          <div className="welcome-overlay" role="dialog" aria-modal="true" aria-label="Welcome to Snip AI">
            <div className="welcome-backdrop" />
            <div className="welcome-glow welcome-glow-one" />
            <div className="welcome-glow welcome-glow-two" />
            <div className="welcome-modal">
              <div className="welcome-modal-icon"><Sparkles size={22} /></div>
              <span className="welcome-modal-eyebrow">SNIP AI</span>
              <h2>{welcomeTitle || "Welcome to Snip AI"}</h2>
              <p>{welcomeSubtitle || "Ready to create your next clips?"}</p>
              <button type="button" className="welcome-continue-button" onClick={() => setShowWelcome(false)}>
                Let's create
              </button>
            </div>
          </div>
        )}
      </main>
      </div>
    </>
  );
}

export default App;
