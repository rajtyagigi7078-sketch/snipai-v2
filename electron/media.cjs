'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { runProcess } = require('./process-runner.cjs');
const { timeRange, enabled, pictureInPicture, audioFilters } = require('./editor-layer-filters.cjs');
const { layout: postLayout, socialLayout, textLayout: postTextLayout, presets: postPresets } = require('./post-templates.json');

const THEMES = ['pop', 'karaoke', 'bold-center', 'punch', 'minimal', 'highlight-box', 'typewriter', 'bounce', 'kinetic', 'podcast', 'yellow-stack', 'violet-pill', 'dual-line', 'bold-karaoke', 'soft-lyric'];
const FONTS = { pop: 'Poppins.ttf', karaoke: 'LeagueSpartan.ttf', 'bold-center': 'Anton.ttf', punch: 'AlfaSlabOne.ttf', minimal: 'Nunito.ttf', 'highlight-box': 'Kanit.ttf', typewriter: 'Teko.ttf', bounce: 'Rubik.ttf', kinetic: 'Oswald.ttf', podcast: 'BebasNeue.ttf', 'yellow-stack': 'Anton.ttf', 'violet-pill': 'Poppins.ttf', 'dual-line': 'Anton.ttf', 'bold-karaoke': 'Anton.ttf', 'soft-lyric': 'Nunito.ttf' };
const EDITOR_TEXT_FONTS = new Set(['Poppins', 'Anton', 'Nunito', 'Oswald', 'Teko']);
const clamp = (value, min, max, fallback) => Number.isFinite(Number(value)) ? Math.max(min, Math.min(max, Number(value))) : fallback;
const color = (value, fallback = '#FFFFFF') => /^#[0-9a-f]{6}$/i.test(value || '') ? value : fallback;
const escapePath = value => path.resolve(value).replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "'\\''").replace(/,/g, '\\,').replace(/\[/g, '\\[').replace(/\]/g, '\\]');

function createMediaBackend(backendOptions) {
  const { resourcesPath = process.resourcesPath, grantPath = () => {} } = backendOptions;
  const rootDir = backendOptions.rootDir || path.resolve(__dirname, '..');
  const emit = backendOptions.emit || backendOptions.send || (() => {});
  const app = backendOptions.app || { isPackaged: Boolean(process.resourcesPath), getPath: name => name === 'downloads' ? (backendOptions.downloads || path.join(backendOptions.userData, 'Clips')) : backendOptions.userData };
  let activeChild = null;
  let shuttingDown = false;
  const children = new Set();
  let activeOperation = false;
  let activeKind = '';
  let activePromise = null;
  let editorReadQueue = Promise.resolve();
  let editorReadVersion = 0;
  let cancelled = false;
  let runtimeReady = null;
  let ytDlpPath = '';
  let ytDlpReady = null;
  let downloaderUpdateRequest = null;
  let waveformQueue = Promise.resolve();
  const waveformRequests = new Map();
  const waveformCache = new Map();
  const mac = process.platform === 'darwin';
  const runtimeName = mac ? 'macos-runtime' : 'windows-runtime';
  const pythonPath = mac ? 'bin/python3' : 'python.exe';
  const runtimeRoot = () => {
    const candidates = [backendOptions.runtimeRoot, process.env.SNIP_AI_RUNTIME_ROOT, app.isPackaged && path.join(resourcesPath, runtimeName), path.join(rootDir, runtimeName)].filter(Boolean);
    const result = candidates.find(p => fs.existsSync(path.join(p, 'python', pythonPath)) && fs.existsSync(path.join(p, 'pipeline', 'pipeline_runner.py')));
    if (!result) throw new Error('The Snip AI runtime is missing. Run the installer to restore Python, FFmpeg and the speech models.');
    return path.resolve(result);
  };
  function runtime() {
    const root = runtimeRoot();
    const result = { root, python: path.join(root, 'python', pythonPath), node: path.join(root, 'node', mac ? 'bin/node' : 'node.exe'), ffmpeg: path.join(root, 'ffmpeg', mac ? 'ffmpeg' : 'ffmpeg.exe'), ffprobe: path.join(root, 'ffmpeg', mac ? 'ffprobe' : 'ffprobe.exe'), pipeline: path.join(root, 'pipeline') };
    for (const key of ['python', 'node', 'ffmpeg', 'ffprobe']) if (!fs.existsSync(result[key])) throw new Error(`Bundled ${key} runtime is missing: ${result[key]}`);
    return result;
  }
  const environment = rt => ({ ...process.env, PYTHONUNBUFFERED: '1', PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', SNIP_AI_RUNTIME_ROOT: rt.root, SNIP_AI_PYTHON: rt.python, SNIP_AI_NODE: rt.node, SNIP_AI_FFMPEG: rt.ffmpeg, SNIP_AI_FFPROBE: rt.ffprobe, SNIP_AI_WHISPER_MODEL_DIR: path.join(rt.root, 'whisper-model'), SNIP_AI_WHISPER_MODEL: 'base', SNIP_AI_HINGLISH_ENGINE: 'swift', SNIP_AI_WHISPER_DEVICE: 'cpu', SNIP_AI_SWIFT_DEVICE: 'cpu', PYTHONPATH: [ytDlpPath, process.env.PYTHONPATH || ''].filter(Boolean).join(path.delimiter), PATH: [path.dirname(rt.python), path.dirname(rt.ffmpeg), path.dirname(rt.node), process.env.PATH || ''].join(path.delimiter) });
  const versionParts = value => String(value || '').replace(/^v/i, '').split(/[+-]/, 1)[0].split('.').map(part => Number(part) || 0).slice(0, 3);
  const isNewerVersion = (candidate, current) => {
    const a = versionParts(candidate), b = versionParts(current);
    for (let i = 0; i < 3; i += 1) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
    return false;
  };
  async function ensureYtDlp(rt) {
    if (!ytDlpReady) ytDlpReady = (async () => {
      const updateDir = path.join(app.getPath('userData'), 'yt-dlp-updates');
      const statePath = path.join(app.getPath('userData'), 'yt-dlp-update.json');
      await fsp.mkdir(updateDir, { recursive: true });
      if (fs.existsSync(path.join(updateDir, 'yt_dlp', '__init__.py'))) ytDlpPath = updateDir;
      const state = await readJson(statePath);
      const fresh = Number(state.checkedAt) > Date.now() - 24 * 60 * 60 * 1000;
      if (fresh && !state.updateError && !isNewerVersion(state.latest, state.version)) return state.version || 'bundled';
      let current = '0.0.0';
      try { current = (await run(rt.python, ['-m', 'yt_dlp', '--version'], { env: environment(rt), timeout: 20000, track: true })).stdout.trim().split(/\s+/)[0] || current; } catch (error) { if (cancelled) throw error; }
      downloaderUpdateRequest = new AbortController();
      try {
        const response = await fetch('https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest', { headers: { 'User-Agent': 'Snip-AI' }, signal: AbortSignal.any([downloaderUpdateRequest.signal, AbortSignal.timeout(10000)]) });
        if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
        const release = await response.json();
        const latest = String(release.tag_name || '').replace(/^v/i, '');
        if (latest && isNewerVersion(latest, current)) {
          emit('youtube-download-progress', { percent: null, downloadedBytes: 0, totalBytes: null, speed: '', eta: '', stage: 'Updating YouTube downloader' });
          await run(rt.python, ['-m', 'pip', 'install', '--disable-pip-version-check', '--no-warn-script-location', '--upgrade', '--target', updateDir, 'yt-dlp[default]'], { env: { ...environment(rt), PIP_NO_INPUT: '1' }, timeout: 180000, track: true });
          ytDlpPath = updateDir;
          current = latest;
        }
        await fsp.writeFile(statePath, JSON.stringify({ checkedAt: Date.now(), version: current, latest }, null, 2));
      } catch (error) {
        if (cancelled) throw error;
        // Updating is best-effort: downloads must continue with the bundled version offline.
        await fsp.writeFile(statePath, JSON.stringify({ checkedAt: Date.now(), version: current, updateError: String(error.message || error) }, null, 2)).catch(() => {});
      } finally {
        downloaderUpdateRequest = null;
      }
      return current;
    })();
    try { return await ytDlpReady; } catch { ytDlpReady = null; return 'bundled'; }
  }
  async function file(value, extensions) {
    if (typeof value !== 'string' || !path.isAbsolute(value)) throw new Error('Choose a local file first.');
    const resolved = path.resolve(value);
    const stat = await fsp.stat(resolved).catch(() => null);
    if (!stat?.isFile()) throw new Error(`File not found: ${resolved}`);
    if (extensions && !extensions.includes(path.extname(resolved).toLowerCase())) throw new Error('Unsupported file format.');
    grantPath(resolved);
    return resolved;
  }
  async function validateLogo(value) {
    try {
      const logo = await file(value, ['.png', '.jpg', '.jpeg', '.webp']);
      if ((await fsp.stat(logo)).size > 25 * 1024 * 1024) {
        throw new Error('The selected logo must be 25 MB or smaller.');
      }
      const result = await run(runtime().ffprobe, [
        '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,width,height', '-of', 'json', logo,
      ], { timeout: 8000 });
      const image = JSON.parse(result.stdout).streams?.[0];
      if (!image || !['png', 'mjpeg', 'webp'].includes(image.codec_name) || !(image.width > 0 && image.height > 0)) {
        throw new Error('The file does not contain a readable image.');
      }
      return logo;
    } catch (error) {
      throw new Error('INPUT_LOGO: Snip AI could not read this logo. Choose a readable PNG, JPEG or WebP up to 25 MB.\n' + error.message);
    }
  }
  function run(executable, args, { cwd, env, logPath, onLine, track = false, signal, timeout = 0, idleTimeout = track ? 15 * 60 * 1000 : 0 } = {}) {
    if (shuttingDown || signal?.aborted || (track && cancelled)) return Promise.reject(new Error('Processing cancelled.'));
    let abort;
    return runProcess(executable, args, { cwd, env, logPath, onLine, timeout,
      idleTimeout,
      isSuspended: backendOptions.isSuspended,
      isCancelled: () => signal?.aborted || (track && cancelled),
      onChild: (child, previous) => {
        if (child) {
          children.add(child);
          if (signal) {
            abort = () => child.kill();
            signal.addEventListener('abort', abort, { once: true });
          }
        } else {
          children.delete(previous);
          if (abort) signal.removeEventListener('abort', abort);
        }
        if (track && child) activeChild = child;
        else if (activeChild === previous) activeChild = null;
      },
    });
  }
  async function ensureRuntime(force = false) {
    if (force) runtimeReady = null;
    if (!runtimeReady) runtimeReady = (async () => {
      const rt = runtime();
      const required = mac ? ['pipeline/runtime_check.py'] : ['python/msvcp140.dll','python/vcruntime140.dll','python/vcruntime140_1.dll','node/msvcp140.dll','pipeline/runtime_check.py'];
      for (const name of required) {
        if (!fs.existsSync(path.join(rt.root,name))) throw new Error(`Bundled file is missing: ${name}`);
      }
      const logDir=path.join(app.getPath('userData'),'diagnostics');
      await fsp.mkdir(logDir,{recursive:true});
      const result=await run(rt.python,[path.join(rt.pipeline,'runtime_check.py'),'--runtime',rt.root,'--output',path.join(logDir,'runtime-check.json')],{env:environment(rt),timeout:120000,track:activeOperation,logPath:path.join(logDir,'runtime-check.log')});
      const line=result.stdout.split(/\r?\n/).find(line=>line.startsWith('SNIP_RUNTIME_CHECK:'));
      const report=line && JSON.parse(line.slice('SNIP_RUNTIME_CHECK:'.length));
      if(!report?.ok)throw new Error('Bundled runtime checks did not complete.');
      return report;
    })();
    try { return await runtimeReady; }
    catch(error) { runtimeReady=null; if(cancelled)throw new Error('Processing cancelled.'); throw new Error(`RUNTIME_DEPENDENCY: Snip AI could not start its bundled engines. If a bundled file was removed, reinstall the latest Snip AI.\n${error.message}`); }
  }
  async function probe(value) {
    const target = await file(value);
    const rt = runtime();
    const result = await run(rt.ffprobe, ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', target], { timeout: 20000 });
    const data = JSON.parse(result.stdout);
    const video = data.streams?.find(s => s.codec_type === 'video');
    if (!video || !(Number(data.format?.duration) > 0)) throw new Error('The selected file contains no playable video.');
    return { ...data, width: video.width, height: video.height, duration: Number(data.format.duration), hasAudio: data.streams.some(s => s.codec_type === 'audio') };
  }
  async function probeEditorLayer(value, kind) {
    if (kind === 'pip') return probe(await file(value, ['.mp4', '.mov', '.m4v', '.webm', '.mkv', '.avi']));
    if (kind !== 'audio') throw new Error('Choose an audio or overlay video file.');
    const target = await file(value, ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac']);
    const result = await run(runtime().ffprobe, ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'format=duration:stream=codec_type', '-of', 'json', target], { timeout: 20000 });
    const data = JSON.parse(result.stdout);
    const duration = Number(data.format?.duration);
    if (!data.streams?.length || !(duration > 0) || !Number.isFinite(duration)) throw new Error('The selected file contains no playable audio.');
    return { duration };
  }
  function readTimelineWaveform(args) {
    const id = args.requestId;
    if (typeof id !== 'string' || id.length > 80 || waveformRequests.has(id)) throw new Error('Invalid waveform request.');
    const controller = new AbortController();
    waveformRequests.set(id, controller);
    const task = waveformQueue.then(async () => {
      const { signal } = controller;
      if (signal.aborted) return null;
      const source = await file(args.path, ['.mp4','.mov','.mkv','.webm','.avi','.m4v','.mp3','.wav','.m4a','.aac','.ogg','.flac']);
      const info = await fsp.stat(source);
      const key = JSON.stringify([source, info.size, info.mtimeMs]);
      if (waveformCache.has(key)) return waveformCache.get(key);
      const rt = runtime();
      const probeResult = await run(rt.ffprobe, ['-v','error','-select_streams','a:0','-show_entries','stream=codec_type:format=duration','-of','json',source], { signal, timeout: 10000 });
      const audioInfo = JSON.parse(probeResult.stdout);
      const duration = Number(audioInfo.format?.duration);
      if (!audioInfo.streams?.length || !Number.isFinite(duration) || duration <= 0) return null;
      const sampleRate = 8000;
      const bucket = Math.max(1, Math.ceil(duration * sampleRate / 512));
      const { stdout } = await run(rt.ffmpeg, ['-v','error','-nostdin','-threads','1','-i',source,'-map','0:a:0','-vn','-sn','-dn','-filter_threads','1',
        '-af', `aresample=${sampleRate}:async=1:first_pts=0,asetnsamples=n=${bucket}:p=0,astats=metadata=1:reset=1:measure_perchannel=none:measure_overall=Peak_level,ametadata=print:key=lavfi.astats.Overall.Peak_level:file=-`,
        '-f','null','-'], { signal, timeout: 120000 });
      const peaks = [...stdout.matchAll(/^lavfi\.astats\.Overall\.Peak_level=(.+)$/gm)].map(([, level]) => {
        const db = Number(level);
        return Number.isFinite(db) ? Math.min(1, 10 ** (db / 20)) : 0;
      });
      const result = peaks.length ? { peaks, secondsPerPeak: bucket / sampleRate } : null;
      if (waveformCache.size >= 24) waveformCache.delete(waveformCache.keys().next().value);
      waveformCache.set(key, result);
      return result;
    }).catch(error => {
      if (controller.signal.aborted) return null;
      throw error;
    }).finally(() => waveformRequests.delete(id));
    waveformQueue = task.catch(() => {});
    return task;
  }
  async function exclusive(kind, operation) {
    if (activeOperation) {
      if (kind !== 'download_youtube' || activeKind !== 'download_youtube') throw new Error('Another media operation is already running.');
      await cancel();
      if (activePromise) await Promise.race([activePromise.catch(() => {}), new Promise(resolve => setTimeout(resolve, 5000))]);
      if (activeOperation) throw new Error('The previous YouTube download is still stopping. Please retry in a moment.');
    }
    activeOperation = true; activeKind = kind; cancelled = false;
    const current = (async () => {
      try { return await operation(); }
      finally { activeOperation = false; activeKind = ''; activeChild = null; cancelled = false; }
    })();
    activePromise = current;
    try { return await current; } finally { if (activePromise === current) activePromise = null; }
  }
  async function cancel() {
    cancelled = true;
    downloaderUpdateRequest?.abort();
    await stopChild(activeChild);
    return null;
  }
  async function stopChild(child) {
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
    if (process.platform !== 'win32') { child.kill('SIGTERM'); return; }
    await new Promise(resolve => {
      const killer = spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
      killer.once('close', code => { if (code !== 0) child.kill(); resolve(); });
      killer.once('error', () => { child.kill(); resolve(); });
    });
  }
  async function shutdown() {
    shuttingDown = true;
    for (const request of waveformRequests.values()) request.abort();
    cancelled = true;
    downloaderUpdateRequest?.abort();
    await Promise.all([...children].map(stopChild));
  }
  async function createClips(args) {
    await ensureRuntime();
    let input = await file(args.inputPath, ['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v']);
    const originalInput = input;
    let scanRange = '';
    if (!['1:1', '16:9', '9:16'].includes(args.format)) throw new Error('Choose a supported video frame.');
    const supportedLanguages = ['english','hinglish','hindi','spanish','portuguese','french','german','tamil','telugu','bengali','marathi','gujarati','punjabi','kannada','malayalam'];
    if (!supportedLanguages.includes(args.audioLanguage)) throw new Error('Choose a supported audio language.');
    const typographyTheme = String(args.captionTemplate || '').startsWith('capsnip:') ? require('./typography.cjs').catalog.find(t => t.key === args.captionTemplate) : null;
    if (args.captionTemplate !== 'none' && !THEMES.includes(args.captionTemplate) && !typographyTheme) throw new Error(`Unsupported caption template: ${args.captionTemplate}`);
    const count = Number(args.requestedClips);
    if (!Number.isInteger(count) || count < 1 || count > 10) throw new Error('Choose between 1 and 10 clips.');
    const duration = args.clipDurationSeconds == null || args.clipDurationSeconds === 0 ? null : Number(args.clipDurationSeconds);
    if (duration !== null && (!Number.isInteger(duration) || duration < 10 || duration > 120)) throw new Error('Choose a clip length between 10 and 120 seconds, or Auto.');
    if (args.logoPath) await validateLogo(args.logoPath);
    const src = await probe(input).catch(error => {
      throw new Error('INPUT_UNREADABLE: Snip AI could not read this video.\n' + error.message);
    });
    if (!src.hasAudio) throw new Error('INPUT_NO_AUDIO: This video has no audio track. Choose a video with spoken audio.');
    if (duration !== null && src.duration + .001 < duration) throw new Error('INPUT_TOO_SHORT: This video is shorter than the selected clip length. Choose a shorter length or Auto.');
    let splitRegions = null;
    if(args.splitRegions){
      if(!Array.isArray(args.splitRegions)||args.splitRegions.length!==2)throw new Error('Select two split-screen regions.');
      const regions=args.splitRegions.map(r=>{
        const {x,y,w,h}=r;
        if(![x,y,w,h].every(Number.isFinite)||x<0||y<0||w<.02||h<.02||x+w>1.001||y+h>1.001)throw new Error('Invalid split-screen selection.');
        if (Math.floor(src.width * w / 2) < 1 || Math.floor(src.height * h / 2) < 1) throw new Error('Invalid split-screen selection: a crop is too small for this video. Enlarge both crop boxes.');
        return r;
      });
      splitRegions = regions;
    }
    const rt = runtime();
    const outputDir = path.join(app.getPath('downloads'), 'Snip AI Clips', `run-${Date.now()}-${randomUUID().slice(0, 8)}`);
    try {
      await fsp.mkdir(outputDir, { recursive: true });
      if ((await fsp.statfs(outputDir)).bavail === 0) throw new Error('ENOSPC: The output drive has no available space.');
    } catch (error) {
      throw new Error(`OUTPUT_UNWRITABLE: Could not prepare the output folder. ${error.message}`);
    }
    const trimStart = Math.max(0, Number(args.trimStart) || 0);
    let sourceOffset = 0;
    const trimEndRaw = args.trimEnd == null ? undefined : Number(args.trimEnd);
    const hasEndTrim = Number.isFinite(trimEndRaw) && trimEndRaw > 0;
    if (trimStart > 0 || hasEndTrim) {
      const sourceDuration = src.duration;
      const trimEnd = hasEndTrim ? Math.min(sourceDuration, trimEndRaw) : sourceDuration;
      if (trimStart > 0 || trimEnd < sourceDuration - 0.05) {
        if (trimEnd <= trimStart + 0.1) throw new Error('Trim end must be after trim start.');
        if (duration !== null && trimEnd - trimStart + .001 < duration) throw new Error('The trimmed video is shorter than the selected clip length. Choose a shorter length or Auto.');
        const trimmed = path.join(outputDir, 'trimmed-source.mp4');
        emit('pipeline-progress', 'Trimming selected video range…');
        await run(rt.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(trimStart), '-i', input, '-t', String(trimEnd - trimStart), '-map', '0:v:0', '-map', '0:a?', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', trimmed], { track: true, logPath: path.join(outputDir, 'trim.log') });
        input = trimmed;
        sourceOffset = trimStart;
        scanRange = `:${trimStart}:${trimEnd}`;
      }
    }
    const splitFilter = splitRegions ? splitScreenFilter(splitRegions) : '';
    if (splitRegions) args.format = '9:16';
    const env = { ...environment(rt), SNIP_AI_OUTPUT_DIR: outputDir, SNIP_AI_WORK_DIR: path.join(outputDir, '.snip-ai-work'), SNIP_AI_TRANSCRIPT_CACHE_DIR: path.join(app.getPath('userData'), 'transcripts'), SNIP_AI_CLIP_DURATION_SECONDS: String(duration || 0), SNIP_AI_CAPTION_OVERRIDES_JSON: JSON.stringify(normalizeOverrides(args.captionOverrides)) };
    env.SNIP_AI_SPLIT_FILTER = splitFilter;
    env.SNIP_AI_PROGRESSIVE = '1';
    env.SNIP_AI_LIVE_WINDOW = args.liveWindow === true ? '1' : '0';
    env.SNIP_AI_PREFER_GPU = backendOptions.preferGpu ? '1' : '0';
    env.SNIP_AI_SCAN_SOURCE = originalInput;
    env.SNIP_AI_SCAN_RANGE = scanRange;
    env.SNIP_AI_ALLOW_CLIP_REUSE = args.allowReuse === true ? '1' : '0';
    const warnings = [];
    let pipelineError;
    let pipelineCause;
    const captureProgress = line => {
      if (line.startsWith('SNIP_GENERATION_WARNING:')) warnings.push(line.slice('SNIP_GENERATION_WARNING:'.length).trim());
      if (line.startsWith('SNIP_GENERATION_ERROR:')) pipelineCause = line.slice('SNIP_GENERATION_ERROR:'.length).trim();
      emit('pipeline-progress', line);
    };
    try {
      await run(rt.python, [path.join(rt.pipeline, 'pipeline_runner.py'), input, args.format, String(count), typographyTheme ? 'pop' : args.captionTemplate, String(Boolean(args.differentCaptions)), args.audioLanguage], { cwd: rt.pipeline, env, track: true, logPath: path.join(outputDir, 'pipeline.log'), onLine: captureProgress });
    } catch (error) {
      if (cancelled || shuttingDown) throw error;
      pipelineError = error;
    }
    const names = (await fsp.readdir(outputDir)).filter(n => /^snip_ai_simple_clip_\d+\.mp4$/i.test(n)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (!names.length) {
      if (pipelineError) throw pipelineCause ? new Error(pipelineCause + '\n' + pipelineError.message) : pipelineError;
      throw new Error(`No clips were produced. See ${path.join(outputDir, 'pipeline.log')}`);
    }
    if (pipelineError) {
      const reason = pipelineCause || pipelineError.message.split(/\r?\n/, 1)[0].replace(/ Full log:.*$/, '');
      warnings.push(`The playable clips were recovered. The remaining processing step failed: ${reason}`);
    }
    let paths = [];
    for (const name of names) {
      const clip = path.join(outputDir, name);
      try {
        const info = await probe(clip);
        if (!info.hasAudio) throw new Error('The rendered clip is missing its audio track.');
        paths.push(clip);
      }
      catch (error) {
        if (cancelled || shuttingDown) throw error;
        emit('pipeline-progress', `Could not validate ${name}: ${error.message}`);
        warnings.push(`${name} did not pass video or audio validation.`);
      }
    }
    const selected = await readJson(path.join(outputDir, '.snip-ai-work', 'selected-generation.json'));
    try {
      await fsp.writeFile(path.join(outputDir, 'electron-job.json'), JSON.stringify({ inputPath: input, originalInput, sourceOffset, format: args.format, splitRegions, captionTemplate: args.captionTemplate, createdAt: new Date().toISOString() }));
    } catch (error) {
      warnings.push('Clip editing metadata could not be saved. The playable clips are still available.');
      emit('pipeline-progress', `Could not save clip editing metadata: ${error.message}`);
    }
    const sourceLayers = args.sourceLayers || {};
    const hasSourceLayers = Boolean(sourceLayers.pip || sourceLayers.overlay || sourceLayers.audio?.length || sourceLayers.sourceVolume != null);
    if (typographyTheme || args.autoScreenText || args.customText?.text || args.logoPath || hasSourceLayers || args.postTemplate) {
      const rendered = [];
      let processed = 0;
      const renderStarted = Date.now();
      const report = fraction => emit('pipeline-progress', 'SNIP_RENDER_PROGRESS:' + JSON.stringify(require('./render-progress.cjs').renderProgress(processed, paths.length, fraction, (Date.now() - renderStarted) / 1000)));
      for (const clip of paths) {
        report(0);
        let enhancementError;
        for (let attempt = 1; attempt <= 2; attempt++) {
          try {
            const editData=await clipEditorData(clip);
            const layers = layersForClip(sourceLayers, { duration: editData.duration, offset: editData.mediaStart ?? editData.originalVideo.offset - sourceOffset }, sourceOffset);
            if (!layers.audio.length && !layers.pip && !layers.overlay && layers.sourceVolume == null && !typographyTheme && !args.autoScreenText && !args.customText?.text && !args.logoPath && !args.postTemplate) {
              rendered.push(clip);
              enhancementError = undefined;
              break;
            }
            const heading=editData.words.slice(0,6).map(word=>word.text).join(' ');
            const palette={pop:['#FFFFFF','#FFE500',64],karaoke:['#FFFFFF','#67E8F9',62],minimal:['#FFFFFF','#FFFFFF',48]};
            const standard=palette[args.captionTemplate] || ['#FFFFFF','#FFE500',64];
            rendered.push(await renderClipEdit({ path: clip, onProgress: report, settings: { ...layers, postTemplate: args.postTemplate, caption: { theme: args.captionTemplate, color: typographyTheme?.baseColor || standard[0], accentColor: typographyTheme?.accent || standard[1], fontSize: typographyTheme?.size || standard[2] }, globalCaptionPosition: { x: 50, y: typographyTheme ? 72 : 62 }, linePositions: {}, onScreenText: args.customText?.text ? [{id:randomUUID(),text:String(args.customText.text).slice(0,200),styleId:args.customText.font,color:args.customText.color,position:{x:args.customText.x,y:args.customText.y},scale:args.customText.size/100,opacity:1}] : args.autoScreenText ? [{id:randomUUID(),text:heading,styleId:'pop',color:'#FFFFFF',position:{x:50,y:16},scale:.8,opacity:1}] : [], logo: args.logoPath ? {src:args.logoPath,position:{x:86,y:10},scale:12,opacity:1} : null } }));
            enhancementError = undefined;
            break;
          } catch (error) {
            if (cancelled || shuttingDown) throw error;
            enhancementError = error;
            emit('pipeline-progress', `Clip ${path.basename(clip)} final render attempt ${attempt} failed: ${error.message}`);
          }
        }
        if (enhancementError) {
          rendered.push(clip);
          const reason = enhancementError.message.split(/\r?\n/)[0].replace(/ Full log:.*$/, '');
          warnings.push(`Extra styling failed for ${path.basename(clip)}. The original render was kept. ${reason}`);
        }
        processed++;
        report(0);
      }
      paths = rendered;
    }
    emit('pipeline-progress', 'SNIP_FINALIZING');
    if (!paths.length) {
      const reason = pipelineCause || 'Rendered files could not be opened as playable clips with audio.';
      throw new Error(`OUTPUT_INVALID: ${reason}\nSee ${outputDir} for logs.`);
    }
    const moments = selected.clips || [];
    if (moments.length > 0 && moments.length < count && !pipelineError &&
        !warnings.some(warning => warning.startsWith('This video range fits up to '))) {
      warnings.push(`Found ${moments.length} of ${count} requested clips that match the selected length and speech criteria.`);
    }
    const captions = moments.map(m => String(m.text || 'A standout moment worth sharing.').trim().slice(0, 140));
    return {
      paths,
      failedClips: Math.max(0, Math.max(moments.length, names.length) - paths.length),
      warnings: [...new Set(warnings)],
      social_captions: paths.map(clip => {
        const index = Number(path.basename(clip).match(/clip_(\d+)/)?.[1]) - 1;
        return captions[index] || 'A standout moment worth sharing.';
      }),
    };
  }
  function splitScreenFilter(regions) {
    const crops = regions.map(({ x, y, w, h }, i) =>
      `[split_in${i}]crop=trunc(iw*${w}/2)*2:trunc(ih*${h}/2)*2:trunc(iw*${x}/2)*2:trunc(ih*${y}/2)*2,scale=1080:960:force_original_aspect_ratio=increase,crop=1080:960,setsar=1[split_out${i}]`);
    return `split=2[split_in0][split_in1];${crops.join(';')};[split_out0][split_out1]vstack=inputs=2`;
  }
  function normalizeOverrides(raw) {
    let candidate;
    try { candidate = typeof raw === 'string' ? JSON.parse(raw || '{}') : raw || {}; } catch { throw new Error('Caption appearance settings are invalid.'); }
    if (!candidate || Array.isArray(candidate) || typeof candidate !== 'object') throw new Error('Caption appearance settings must be an object.');
    const clean = {};
    for (const key of ['primaryColor', 'accentColor', 'titleColor', 'boxColor']) if (candidate[key] !== undefined) clean[key] = color(candidate[key]);
    for (const [key, min, max] of [['fontScale', 75, 150], ['verticalPosition', .35, .82], ['titleScale', 75, 150], ['titlePosition', .1, .9], ['lineHeightRatio', 1, 1.5], ['logoScale', 5, 35], ['logoOpacity', .2, 1], ['logoX', 0, 1], ['logoY', 0, 1]]) if (candidate[key] !== undefined) clean[key] = clamp(candidate[key], min, max, min);
    if (typeof candidate.titleText === 'string') clean.titleText = candidate.titleText.replace(/[\x00-\x1f]/g, ' ').slice(0, 120);
    if (['fade', 'side-reveal', 'blur-in', 'single'].includes(candidate.animation)) clean.animation = candidate.animation;
    if (candidate.logoPath) {
      if (!path.isAbsolute(candidate.logoPath) || !fs.existsSync(candidate.logoPath) || !['.png', '.jpg', '.jpeg', '.webp'].includes(path.extname(candidate.logoPath).toLowerCase())) throw new Error('Choose an existing PNG, JPEG or WebP logo.');
      clean.logoPath = candidate.logoPath;
    }
    return clean;
  }
  function liveImportError(error) {
    const message = String(error?.message || error);
    if (/sign.in|bot/i.test(message)) return new Error('YouTube sign-in check: YouTube blocked access to this stream.');
    if (/private|members.only|not available|unavailable|removed/i.test(message)) {
      return new Error('Stream unavailable: YouTube reports that this broadcast is private, restricted, or unavailable.');
    }
    if (/429|too many requests/i.test(message)) return new Error('YouTube rate limit: YouTube is temporarily blocking stream checks.');
    return new Error('Stream verification failed: ' + message.split(/\r?\n/, 1)[0]);
  }
  async function downloadYoutube(args) {
    const url = new URL(String(args.url || ''));
    if (url.protocol !== 'https:' || url.username || url.password || !['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'].includes(url.hostname)) throw new Error('Enter a valid YouTube video URL.');
    const rt = runtime();
    await ensureYtDlp(rt);
    if (cancelled) throw new Error('Download cancelled.');
    const urlLooksLive = /(^|[?&/])live(?:=1)?(?:[&#/]|$)/i.test(`${url.pathname}${url.search}`) || /\/live\//i.test(url.pathname);
    const outputDir = path.join(app.getPath('downloads'), 'Snip AI Downloads', `download-${Date.now()}`);
    await fsp.mkdir(outputDir, { recursive: true });
    const status = stage => emit('youtube-download-progress', { percent: null, downloadedBytes: 0,
      totalBytes: null, speed: '', eta: '', stage, liveMode: Boolean(args.capture) });
    const readStatus = async () => {
      const metadata = await run(rt.python, ['-m', 'yt_dlp', '--ignore-config', '--js-runtimes', `node:${rt.node}`,
        '--no-playlist', '--skip-download', '--socket-timeout', '15', '--retries', '1', '--print', '%(title)j',
        '--print', '%(thumbnail)j', '--print', '%(live_status)j', '--print', '%(duration)j', url.href],
        { env: environment(rt), track: true, timeout: args.capture || urlLooksLive ? 75000 : 30000,
          logPath: path.join(outputDir, 'verify.log') });
      const [title, thumbnail, liveStatus, duration] = metadata.stdout.trim().split(/\r?\n/).map(line => {
        try { return JSON.parse(line); } catch { return null; }
      });
      if (typeof title === 'string' && typeof thumbnail === 'string') emit('youtube-download-preview', { title, thumbnail });
      return { liveStatus, duration };
    };
    status(args.capture ? 'Verifying stream status' : 'Reading video information');
    let info;
    try { info = await readStatus(); }
    catch (error) {
      if (cancelled || shuttingDown) throw error;
      if (args.capture || urlLooksLive) throw liveImportError(error);
      info = {};
    }
    if (info.liveStatus === 'is_live' && args.capture) {
      try { return await captureLive({ ...args, seconds: 60 }); }
      catch (error) {
        if (cancelled || shuttingDown || !['LIVE_NO_MOMENTS', 'LIVE_CAPTURE_FAILED'].includes(error.code)) throw error;
        status('Rechecking stream after capture ended');
        info = await readStatus().catch(() => { throw error; });
        if (info.liveStatus !== 'was_live' && info.liveStatus !== 'post_live') throw error;
      }
    }
    if (info.liveStatus === 'is_upcoming') throw new Error('Stream not started: This YouTube broadcast is still scheduled.');
    if (info.liveStatus === 'post_live') throw new Error('Replay still processing: YouTube has not made this replay playable yet.');
    if (info.liveStatus === 'is_live') throw new Error('Active live stream: Select Live capture to save moments.');
    if ((args.capture || args.autoReplay) && info.liveStatus === 'was_live') {
      if (!Number.isFinite(info.duration) || info.duration < 10) throw new Error('Replay duration unavailable: The replay is unreadable or shorter than ten seconds.');
      if ((await backendOptions.freePlan?.status())?.remaining === 0) {
        throw new Error('Both free imports used. Try after midnight IST or upgrade.');
      }
      const result = await downloadReplayHighlights(rt, url, outputDir, info.duration, args);
      await backendOptions.freePlan?.useLink();
      return result;
    }
    if (args.capture) throw new Error('Live stream not found: This link does not point to an active broadcast or a playable replay.');
    if (urlLooksLive && args.autoReplay && !info.liveStatus) throw new Error('Stream status unavailable: YouTube did not confirm whether this broadcast has ended.');
    if ((await backendOptions.freePlan?.status())?.remaining===0) throw Error('Both free imports used. Try after midnight IST or upgrade.');
    emit('youtube-download-progress', { percent: null, downloadedBytes: 0, totalBytes: null, speed: '', eta: '', stage: 'Starting video transfer' });
    const result = await run(rt.python, ['-m', 'yt_dlp', '--js-runtimes', `node:${rt.node}`, '--ffmpeg-location', rt.ffmpeg, '--no-playlist', '--newline', '--progress', '--socket-timeout', '20', '--retries', '2', '--progress-template', 'download:SNIP_PROGRESS:%(progress._percent_str)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress._speed_str)s|%(progress._eta_str)s', '--format', 'bv*[height<=1080]+ba/b[height<=1080]/b', '--merge-output-format', 'mp4', '--restrict-filenames', '--print', 'after_move:filepath', '--output', path.join(outputDir, '%(title).100s-%(id)s.%(ext)s'), url.href], { env: environment(rt), track: true, logPath: path.join(outputDir, 'download.log'), onLine: line => {
      if (!line.includes('SNIP_PROGRESS:')) return;
      const [percent, downloaded, total, estimated, speed, eta] = line.split('SNIP_PROGRESS:')[1].split('|');
      emit('youtube-download-progress', { percent: parseFloat(percent) || 0, downloadedBytes: Number(downloaded) || 0, totalBytes: Number(total) || Number(estimated) || null, speed: speed || '', eta: eta || '', stage: 'Downloading video' });
    } });
    if (cancelled) throw new Error('Download cancelled.');
    const found = result.stdout.split(/\r?\n/).map(s => s.trim()).reverse().find(s => path.isAbsolute(s) && fs.existsSync(s));
    if (!found) throw new Error(`Downloader did not return a video. See ${outputDir}`);
    await probe(found);
    await backendOptions.freePlan?.useLink();
    emit('youtube-download-progress', { percent: 100, downloadedBytes: 0, totalBytes: null, speed: '', eta: '', stage: 'Download complete' });
    return found;
  }
  async function downloadReplayHighlights(rt, url, folder, duration, args) {
    const { replayWindows } = require('./replay-highlights.cjs');
    const count = liveCaptureCount(args.count);
    const seconds = [30, 60].includes(Number(args.seconds)) ? Number(args.seconds) : 60;
    const status = payload => emit('youtube-download-progress', {
      percent: null, downloadedBytes: 0, totalBytes: null, speed: '', eta: '', liveMode: false, ...payload,
    });
    const options = ['-m', 'yt_dlp', '--ignore-config', '--js-runtimes', `node:${rt.node}`,
      '--ffmpeg-location', rt.ffmpeg, '--no-playlist', '--socket-timeout', '12', '--retries', '1'];
    const runReplay = (flags, timeout, name) => run(rt.python, [...options, ...flags, url.href],
      { track: true, env: environment(rt), timeout, logPath: path.join(folder, name) });
    let transcript = '';
    if (!args.capture) {
      status({ stage: 'Reading replay captions' });
      await runReplay(['--skip-download', '--write-subs', '--write-auto-subs', '--sub-format', 'vtt',
        '--sub-langs', 'en,hi,en-orig,hi-orig', '-o', path.join(folder, 'captions.%(ext)s')], 65000, 'captions.log')
        .catch(error => { if (cancelled || shuttingDown) throw error; });
      for (const language of ['hi-orig', 'en-orig', 'hi', 'en']) {
        transcript = await fsp.readFile(path.join(folder, `captions.${language}.vtt`), 'utf8').catch(() => '');
        if (transcript) break;
      }
    }
    status({ stage: 'Checking replay chat for highlight spikes' });
    await runReplay(['--skip-download', '--write-subs', '--sub-langs', 'live_chat',
      '-o', path.join(folder, 'chat.%(ext)s')], 75000, 'chat.log')
      .catch(error => { if (cancelled || shuttingDown) throw error; });
    const chatFile = path.join(folder, 'chat.live_chat.json');
    const chat = await fsp.readFile(chatFile, 'utf8').catch(() => fsp.readFile(chatFile + '.part', 'utf8')).catch(() => '');
    const windows = replayWindows({ chat, transcript, starts: [], duration, count, seconds, chatOnly: args.capture === true });
    if (!windows.length) {
      if (args.capture) throw new Error(chat.trim()
        ? 'No chat highlights found: Replay chat did not have a distinct spike with a complete 60-second window.'
        : 'Replay chat unavailable: YouTube did not provide readable chat history for this replay.');
      if (!chat.trim() && !transcript.trim()) {
        throw new Error('Replay signals unavailable: YouTube did not provide readable replay chat or timestamped captions.');
      }
      throw new Error('No highlight moments found: The available replay chat and captions did not contain a usable highlight signal.');
    }
    let saved = 0;
    const failures = [];
    for (const [index, { start, end }] of windows.entries()) {
      status({ stage: `Downloading replay window ${index + 1}/${windows.length}`, percent: Math.round(100 * index / windows.length) });
      const output = path.join(folder, `capture-${String(index + 1).padStart(2, '0')}.mp4`);
      try {
        await runReplay(['--download-sections', `*${start}-${end}`, '--force-keyframes-at-cuts',
          '--downloader-args', 'ffmpeg_o:-preset ultrafast',
          '--format', 'bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720][ext=mp4]',
          '--merge-output-format', 'mp4', '-o', output], 240000, `window-${index + 1}.log`);
        const info = await probe(output);
        if (!info.hasAudio || Math.abs(info.duration - (end - start)) >= 1) {
          throw new Error('YouTube did not return a complete video and audio window.');
        }
        saved++;
      } catch (error) {
        if (cancelled || shuttingDown) throw error;
        failures.push(error.message.split(/\r?\n/, 1)[0]);
        await fsp.rm(output, { force: true });
      }
    }
    if (!saved) throw new Error(`Replay window download failed: ${failures[0] || 'Try different timestamps.'}`);
    const result = await assembleLiveProject(folder, { replay: true, status });
    return { ...result, requested: count, skipped: count - result.boundaries.length };
  }
  let liveCaptureFolder;
  function liveCaptureCount(value) {
    const count = Number(value ?? 5);
    if (!Number.isInteger(count) || count < 1 || count > 10) throw new Error('Choose between 1 and 10 live clips.');
    return count;
  }
  async function captureLive(args) {
    let url;
    try { url = new URL(String(args.url || '')); } catch { throw new Error('Enter a valid YouTube live URL.'); }
    if (url.protocol !== 'https:' || !['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'].includes(url.hostname) || url.username || url.password) {
      throw new Error('Enter a valid YouTube live URL.');
    }
    const count = liveCaptureCount(args.count), seconds = 60;
    if ((await backendOptions.freePlan?.status())?.remaining === 0) {
      throw new Error('Both free imports used. Try after midnight IST or upgrade.');
    }
    const rt = runtime();
    const folder = path.join(app.getPath('downloads'), 'Snip AI Downloads', 'live-' + randomUUID());
    await fsp.mkdir(folder, { recursive: true });
    const script = path.join(folder, 'live_capture.py');
    await fsp.writeFile(script, await fsp.readFile(path.join(__dirname, 'live_capture.py')));
    liveCaptureFolder = folder;
    let captures = [];
    let issue = '';
    let ready = false;
    const status = payload => emit('youtube-download-progress', { percent: null, downloadedBytes: 0, totalBytes: null, speed: '', eta: '', liveMode: true, savedMoments: captures.length, acceptingMoments: ready && Boolean(liveCaptureFolder), ...payload });
    try {
      await run(rt.python, ['-u', script, '--url', url.href, '--folder', folder, '--node', rt.node, '--ffmpeg', rt.ffmpeg,
        '--count', String(count), '--seconds', String(seconds)], {
        env: environment(rt), track: true, timeout: 32 * 60 * 1000, idleTimeout: 0, logPath: path.join(folder, 'capture.log'),
        onLine: line => {
          const marker = line.indexOf('SNIP_LIVE:');
          if (marker < 0) return;
          let event;
          try { event = JSON.parse(line.slice(marker + 10)); } catch { return; }
          if (event.stage === 'DVR ready') ready = true;
          if (/^capture-\d{2}\.mp4$/.test(event.file)) captures.push(path.join(folder, event.file));
          if (event.error) {
            const reason = String(event.error);
            issue = /sign in to confirm/i.test(reason)
              ? 'YouTube requires a sign-in check for this stream. Try the link again later or use another active live stream.'
              : reason.split(/\r?\n/, 1)[0];
          }
          status({ stage: event.stage + (event.capturedFrom ? ' (' + event.capturedFrom + ')' : '') + ' · ' + captures.length + '/' + count + ' saved' });
        },
      });
    } catch (error) {
      if (cancelled || shuttingDown) throw new Error(issue || error.message);
      issue ||= error.message.split(/\r?\n/, 1)[0];
    } finally {
      liveCaptureFolder = null;
      await fsp.rm(script, { force: true }).catch(() => {});
      for (const filename of (await fsp.readdir(folder)).filter(name => /^chat(?:-\d+)?\.live_chat\./.test(name) || /^capture-\d{2}\.partial\.mp4$/.test(name) || ['audio.m3u8', 'video.m3u8'].includes(name))) {
        await fsp.rm(path.join(folder, filename), { force: true }).catch(() => {});
      }
    }
    let result;
    try { result = await assembleLiveProject(folder, { seconds, issue, status }); }
    catch (error) {
      if (cancelled || shuttingDown || error.code === 'LIVE_NO_MOMENTS' || error.code === 'LIVE_CAPTURE_FAILED') throw error;
      status({ stage: 'Recovering saved live moments', acceptingMoments: false });
      try { result = await assembleLiveProject(folder, { seconds, status, forceNormalize: true }); }
      catch (recoveryError) {
        if (cancelled || shuttingDown) throw recoveryError;
        throw new Error('Live timeline recovery failed: ' + recoveryError.message.split(/\r?\n/, 1)[0]);
      }
    }
    await backendOptions.freePlan?.useLink();
    return { ...result, requested: count, skipped: count - result.boundaries.length };
  }
  async function assembleLiveProject(folder, { seconds, replay, issue, forceNormalize = false, status = () => {} } = {}) {
    const rt = runtime();
    const valid = [];
    const captureNames = (await fsp.readdir(folder)).filter(name => /^capture-\d{2}\.mp4$/.test(name)).sort().slice(0, 10);
    status({ stage: 'Checking captured moments', acceptingMoments: false });
    for (const name of captureNames) {
      const candidate = path.join(folder, name);
      try {
        const info = await probe(candidate);
        if (info.hasAudio && (seconds ? Math.abs(info.duration - seconds) < 1 : info.duration >= (replay ? 9.9 : 29) && info.duration <= 61)) {
          valid.push({ candidate, duration: info.duration, info });
        }
      } catch (error) {
        if (cancelled || shuttingDown) throw error;
      }
    }
    if (!valid.length) {
      const error = new Error(issue ? 'Live capture failed: ' + issue : 'No live moments captured: No usable highlight or complete DVR window was saved.');
      error.code = issue ? 'LIVE_CAPTURE_FAILED' : 'LIVE_NO_MOMENTS';
      throw error;
    }
    status({ stage: 'Preparing captured moments', savedMoments: valid.length, acceptingMoments: false });
    const project = path.join(folder, 'Captured live moments.mp4');
    const temporary = path.join(folder, 'timeline-' + randomUUID() + '.partial.mp4');
    const list = path.join(folder, 'captures.txt');
    const signature = info => JSON.stringify(info.streams.map(stream => [stream.codec_type, stream.codec_name, stream.width,
      stream.height, stream.pix_fmt, stream.time_base, stream.sample_rate, stream.channels]));
    const options = ['-v', 'error', '-nostdin', '-y'];
    if (!forceNormalize && valid.every(entry => signature(entry.info) === signature(valid[0].info))) {
      await fsp.writeFile(list, valid.map(entry => "file '" + path.basename(entry.candidate) + "'").join('\n'));
      options.push('-f', 'concat', '-safe', '1', '-i', list, '-c', 'copy');
    } else {
      const width = valid[0].info.width, height = valid[0].info.height;
      valid.forEach(entry => options.push('-i', entry.candidate));
      const normalization = valid.flatMap((_, i) => [
        `[${i}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,setpts=PTS-STARTPTS[v${i}]`,
        `[${i}:a]aformat=sample_rates=48000:channel_layouts=stereo,asetpts=PTS-STARTPTS[a${i}]`,
      ]);
      const labels = valid.map((_, i) => `[v${i}][a${i}]`).join('');
      options.push('-filter_complex_threads', '2', '-filter_complex',
        [...normalization, `${labels}concat=n=${valid.length}:v=1:a=1[video][audio]`].join(';'),
        '-map', '[video]', '-map', '[audio]', '-c:v', 'libx264', '-preset', 'veryfast', '-c:a', 'aac');
    }
    try {
      await run(rt.ffmpeg, [...options, '-movflags', '+faststart', temporary],
        { track: true, timeout: 10 * 60 * 1000, logPath: path.join(folder, 'timeline.log') });
      const stitched = await probe(temporary);
      let offset = 0;
      const entries = valid.map(entry => {
        const capture = { path: entry.candidate, offset, duration: entry.duration };
        offset += entry.duration;
        return capture;
      });
      if (!stitched.hasAudio || Math.abs(stitched.duration - offset) > 1) throw new Error('The captured timeline could not be aligned. The individual captures are still saved.');
      await fsp.rename(temporary, project);
      await fsp.writeFile(project + '.live.json', JSON.stringify(entries));
      grantPath(project);
      return { path: project, boundaries: entries.map(entry => entry.offset), skipped: captureNames.length - valid.length };
    } finally {
      await fsp.rm(temporary, { force: true }).catch(() => {});
    }
  }
  async function readLiveProject(input) {
    if (path.basename(String(input)).toLowerCase() !== 'captured live moments.mp4') return null;
    const dir = path.dirname(path.resolve(input));
    let saved;
    try {
      saved = JSON.parse(await fsp.readFile(input + '.live.json', 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT' && !fs.existsSync(path.join(dir, 'capture-01.mp4'))) return null;
      // Existing capture files or invalid metadata still indicate a damaged project.
    }
    const entries = Array.isArray(saved) ? saved.filter(Boolean).map(entry => ({
      path: path.join(dir, path.basename(String(entry.path))), offset: entry.offset, duration: entry.duration,
    })) : [];
    let cursor = 0;
    if (!entries.length || entries.length > 10 || !entries.every(entry => {
      const valid = /^capture-\d{2}\.mp4$/.test(path.basename(entry.path)) && Number.isFinite(entry.offset)
        && Math.abs(entry.offset - cursor) < .1 && Number.isFinite(entry.duration) && entry.duration > 0 && entry.duration <= 61
        && fs.existsSync(entry.path);
      cursor += entry.duration;
      return valid;
    })) throw new Error('This live timeline is missing its capture files or project metadata. Keep the timeline and its capture files together in their original folder.');
    return entries;
  }
  async function generateLiveProject(args, entries) {
    const paths = [], warnings = [], social_captions = [];
    const start = Math.max(0, Number(args.trimStart) || 0);
    const end = Number(args.trimEnd) || Infinity;
    const minimum = Math.max(10, Number(args.clipDurationSeconds) || 0);
    const selected = entries.map((entry, index) => ({ entry, index })).filter(({ entry }) =>
      Math.min(end, entry.offset + entry.duration) - Math.max(start, entry.offset) + .001 >= minimum);
    const requested = args.requestedClips > 0 ? Math.min(10, args.requestedClips) : selected.length;
    if (!selected.length) throw new Error('No live moment fits the selected trim and clip length. Choose Auto or shorten the clip length.');
    if (selected.length < requested) warnings.push(`Only ${selected.length} of ${requested} requested clips fit the selected trim and length.`);
    for (const [attempt, { entry, index }] of selected.entries()) {
      if (paths.length >= requested) break;
      if (cancelled || shuttingDown) throw new Error('Processing cancelled.');
      emit('pipeline-progress', 'SNIP_LIVE_BATCH:' + JSON.stringify({ attempt, total: selected.length, completed: paths.length, requested, moment: index + 1 }));
      const first = Math.max(0, start - entry.offset);
      const last = Math.min(entry.duration, end - entry.offset);
      try {
        const result = await createClips({ ...args, inputPath: entry.path, liveWindow: true, requestedClips: 1, trimStart: first,
          trimEnd: last, sourceLayers: layersForClip(args.sourceLayers || {}, entry, 0) });
        if (!result.paths.length) throw new Error('No usable clip was found.');
        paths.push(...result.paths);
        social_captions.push(...result.social_captions);
        warnings.push(...result.warnings);
      } catch (error) {
        if (cancelled) throw error;
        warnings.push('Live moment ' + (index + 1) + ': ' + error.message.split(/\r?\n/, 1)[0]);
      }
    }
    if (!paths.length) throw new Error(warnings.join('\n') || 'No live moments intersect the selected trim range.');
    return { paths, warnings: [...new Set(warnings)], social_captions, failedClips: Math.max(0, requested - paths.length) };
  }
  async function readJson(target) { try { return JSON.parse(await fsp.readFile(target, 'utf8')); } catch { return {}; } }
  function layersForClip(layers, clip, sourceOffset) {
    const start = clip.offset + sourceOffset;
    const end = start + clip.duration;
    const toLocal = layer => {
      const first = Math.max(start, Number(layer.start));
      const last = Math.min(end, Number(layer.end));
      if (!(last > first)) return null;
      return { ...layer, start: first - start, end: last - start, offset: (Number(layer.offset) || 0) + first - Number(layer.start) };
    };
    const audio = (Array.isArray(layers.audio) ? layers.audio.slice(0, 8) : []).filter(Boolean).map(toLocal).filter(Boolean);
    return { audio, pip: layers.pip ? toLocal(layers.pip) ?? undefined : undefined,
      overlay: layers.overlay ? toLocal(layers.overlay) ?? undefined : undefined, sourceVolume: layers.sourceVolume };
  }

  async function clipEditorData(value) {
    const clipPath = await file(value, ['.mp4']);
    const info = await probe(clipPath);
    const saved = await readJson(`${clipPath}.editor.json`);
    if (saved.sourcePath && fs.existsSync(saved.sourcePath)) {
      grantPath(saved.sourcePath);
      if (saved.originalVideo?.src && fs.existsSync(saved.originalVideo.src)) grantPath(saved.originalVideo.src);
      if (saved.settings?.postTemplate?.logoPath) await validateLogo(saved.settings.postTemplate.logoPath).catch(() => {});
      for (const layer of [...(saved.settings?.audio || []), saved.settings?.pip, saved.settings?.overlay].filter(Boolean)) {
        if (typeof layer.src === 'string' && fs.existsSync(layer.src)) grantPath(layer.src);
      }
      const splitFramed = saved.splitFramed ??
        Boolean((await readJson(path.join(path.dirname(clipPath), 'electron-job.json'))).splitRegions);
      return { ...saved, splitFramed, width: saved.width || info.width, height: saved.height || info.height, duration: saved.duration || info.duration };
    }
    const outputDir = path.dirname(clipPath);
    const selected = await readJson(path.join(outputDir, '.snip-ai-work', 'selected-generation.json'));
    const job = await readJson(path.join(outputDir, 'electron-job.json'));
    const stem = path.parse(clipPath).name;
    const relative = await readJson(path.join(outputDir, '.snip_ai_tmp', `${stem}.ffmpeg.transcript.json`));
    let words = (relative.segments || []).flatMap(s => s.words || []).map(w => ({ text: String(w.text || w.word || '').trim(), start: Number(w.start), end: Number(w.end) })).filter(w => w.text && w.end > w.start);
    const index = Math.max(0, Number(stem.match(/clip_(\d+)/)?.[1] || 1) - 1);
    const moment = selected.clips?.[index];
    const original = job.inputPath || selected.video;
    if (!original || !moment || !fs.existsSync(original)) throw new Error('This clip has no editable source metadata. Generate a new clip set to edit captions without burning them twice.');
    const start = Number(moment.start ?? moment.start_time ?? moment.clip_start ?? moment.start_sec ?? 0);
    const end = Number(moment.end ?? moment.end_time ?? moment.clip_end ?? moment.end_sec);
    if (!(end > start)) throw new Error('The source clip timing is missing.');
    if (!words.length) {
      let transcript = await readJson(path.join(outputDir, '.snip-ai-work', 'transcript.json'));
      if (!transcript.segments?.length) transcript = await readJson(path.join(path.dirname(original), `${path.parse(original).name}.transcript.json`));
      words = (transcript.segments || []).flatMap(s => s.words || []).filter(w => Number(w.end) > start && Number(w.start) < end).map(w => ({ text: String(w.text || w.word || '').trim(), start: Math.max(0, Number(w.start) - start), end: Math.min(end - start, Number(w.end) - start) })).filter(w => w.text && w.end > w.start);
    }
    const work = path.join(outputDir, '.editor-work');
    await fsp.mkdir(work, { recursive: true });
    const clean = path.join(work, `${stem}.source.mp4`);
    if (!fs.existsSync(clean)) {
      const rt = runtime();
      const filter = job.format === '1:1' ? 'crop=min(iw\\,ih):min(iw\\,ih):(iw-ow)/2:(ih-oh)/2,scale=1080:1080,pad=1080:1920:0:440' : job.format === '9:16' ? 'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920:(iw-ow)/2:(ih-oh)/2,setsar=1' : 'scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2';
      await run(rt.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(start), '-i', original, '-t', String(end - start), '-vf', job.splitRegions ? splitScreenFilter(job.splitRegions) : filter, '-map', '0:v:0', '-map', '0:a?', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', clean], { track: true, logPath: path.join(work, 'editor-source.log'), onLine: line => emit('pipeline-progress', line) });
      await probe(clean);
    }
    const theme = job.captionTemplate || 'pop';
    const lineGroups = [];
    const engine = require(path.join(runtime().pipeline, 'ffmpeg-captions', 'engine.cjs'));
    const groupSize = engine.TEMPLATES[theme]?.wordsPerLine || 5;
    for (let i = 0; i < words.length; i += groupSize) {
      const group = words.slice(i, i + groupSize);
      lineGroups.push({ id: `line-${lineGroups.length}`, words: group, start: group[0].start, end: group[group.length - 1].end });
    }
    const data = { sourcePath: clean, words, lineGroups, duration: end - start, width: info.width, height: info.height, theme,
      splitFramed: Boolean(job.splitRegions), originalVideo: { src: job.originalInput || original, offset: start + (Number(job.sourceOffset) || 0) }, mediaStart: start };
    await fsp.writeFile(`${clipPath}.editor.json`, JSON.stringify(data));
    grantPath(clean);
    return data;
  }
  const offsetFilter = (filter, dx = 0, dy = 0) => filter
    .replace(/(:x=|drawbox=x=)('([^']*)'|[^:,]+)/g, (_, prefix, value, quoted) => `${prefix}'(${quoted ?? value})+${dx.toFixed(3)}'`)
    .replace(/(:y=)('([^']*)'|[^:,]+)/g, (_, prefix, value, quoted) => `${prefix}'(${quoted ?? value})+${dy.toFixed(3)}'`);
  const pendingPreviewProxies = new Map();
  async function readPreviewProxy(args) {
    const source = await file(args.path, ['.mp4']);
    const { size, mtimeMs } = await fsp.stat(source);
    const id = createHash('sha256').update(JSON.stringify(['preview-v1', source, size, mtimeMs])).digest('hex').slice(0, 24);
    const work = path.join(path.dirname(source), '.preview-cache');
    const output = path.join(work, id + '.mp4');
    if (!fs.existsSync(output)) {
      if (!pendingPreviewProxies.has(output)) {
        const task = (async () => {
          await fsp.mkdir(work, { recursive: true });
          const temp = path.join(work, id + '-' + randomUUID() + '.partial.mp4');
          try {
            await run(runtime().ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-threads', '2', '-i', source,
              '-map', '0:v:0', '-map', '0:a:0?', '-filter_threads', '2',
              '-vf', "scale=w='min(iw,960)':h='min(ih,960)':force_original_aspect_ratio=decrease:force_divisible_by=2,fps=30",
              '-c:v', 'libx264', '-threads', '2', '-preset', 'ultrafast', '-crf', '22', '-pix_fmt', 'yuv420p',
              '-g', '30', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', temp],
            { track: true, logPath: path.join(work, id + '.log') });
            await probe(temp);
            await fsp.rename(temp, output);
          } finally {
            await fsp.rm(temp, { force: true });
          }
        })().finally(() => pendingPreviewProxies.delete(output));
        pendingPreviewProxies.set(output, task);
      }
      await pendingPreviewProxies.get(output);
    }
    grantPath(output);
    return output;
  }
  async function postTemplateSource(data) {
    if (data.splitFramed) {
      const info = await probe(data.sourcePath);
      return { sourcePath: data.sourcePath, width: info.width, height: info.height, hasAudio: info.hasAudio };
    }
    const original = data.originalVideo;
    if (!original?.src || !fs.existsSync(original.src)) throw new Error('The original video is needed to fit this clip into a post template.');
    const rt = runtime();
    const source = await file(original.src, ['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v']);
    const { size, mtimeMs } = await fsp.stat(source);
    // Cache by the selected source range so templates can be swapped without cutting it again.
    const cacheId = createHash('sha256').update(JSON.stringify([source, size, mtimeMs, original.offset, data.duration])).digest('hex').slice(0, 18);
    const work = path.dirname(data.sourcePath);
    const output = path.join(work, `post-source-${cacheId}.mp4`);
    if (!fs.existsSync(output)) {
      const temp = path.join(work, `post-source-${randomUUID()}.partial.mp4`);
      try {
        await run(rt.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-ss', String(original.offset), '-i', source,
          '-t', String(data.duration), '-map', '0:v:0', '-map', '0:a:0?', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1',
          '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', temp],
        { track: true, logPath: path.join(work, 'post-source.log') });
        await probe(temp);
        await fsp.rename(temp, output);
      } finally {
        await fsp.rm(temp, { force: true });
      }
    }
    const info = await probe(output);
    return { sourcePath: output, width: info.width, height: info.height, hasAudio: info.hasAudio };
  }
  async function postTemplateFilter(template, work, runId, fonts, graph, command, inputIndex, source, videoCut) {
    const preset = postPresets.find(item => item.id === template.id);
    if (!preset) throw new Error('Choose a supported post template.');
    const { width, height } = postLayout;
    const { inset, mediaHeight, mediaTop, nameTop } = preset.art ? socialLayout : postLayout;
    const nameX = preset.art ? socialLayout.nameX : inset;
    const mediaWidth = width - inset * 2;
    const filters = [
      `scale=${mediaWidth}:${mediaHeight}:force_original_aspect_ratio=decrease:force_divisible_by=2`,
      `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:${preset.background.replace('#', '0x')}`,
      'setsar=1',
    ];
    if (template.roundedVideo) {
      const radius = 32;
      const distance = `hypot(max(0,max(${radius}-X,X-W+1+${radius})),max(0,max(${radius}-Y,Y-H+1+${radius})))`;
      const channels = ['r', 'g', 'b'].map((channel, index) => {
        const background = parseInt(preset.background.slice(1 + index * 2, 3 + index * 2), 16);
        return `${channel}='if(gt(${distance},${radius}),${background},${channel}(X,Y))'`;
      });
      filters.splice(1, 0, 'format=gbrp', 'geq=' + channels.join(':'), 'format=yuv420p');
    }
    const clean = (value, limit) => String(value ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, limit);
    const handle = clean(template.handle || template.name, 24).replace(/^@+/, '');
    const hook = clean(template.autoHook ? template.resolvedHook : template.hook, 65).match(/.{1,30}(?:\s|$)|.{1,30}/gu)?.map(line => line.trim()).join('\n');
    const text = postTextLayout;
    const captionLift = clamp(template.captionLift, 0, text.maxLift, 0);
    const usernameLift = clamp(template.usernameLift, 0, text.maxLift, 0);
    const captionTop = mediaTop - text.captionGap - (hook?.split('\n').length || 1) * text.lineHeight - captionLift;
    const usernameTop = captionTop - text.usernameHeight - text.usernameGap - usernameLift;

    let label = 'postBase';
    graph.push(`[${source}]${videoCut},${filters.join(',')}[${label}]`);
    filters.length = 0;
    if (preset.art) {
      const artFile = path.join(work, `post-${runId}-art.png`);
      await fsp.writeFile(artFile, await fsp.readFile(path.join(__dirname, 'post-art', `${preset.art}.png`)));
      command.push('-i', artFile);
      graph.push(`[${label}][${inputIndex++}:v]overlay=x=0:y=0:repeatlast=1[postArt]`);
      label = 'postArt';
      if (template.logoPath) {
        const avatar = await validateLogo(template.logoPath);
        const { avatarX, avatarY, avatarSize } = socialLayout;
        command.push('-i', avatar);
        graph.push(`[${inputIndex++}:v]scale=${avatarSize}:${avatarSize}:force_original_aspect_ratio=increase,crop=${avatarSize}:${avatarSize},setsar=1,format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lte(hypot(X-W/2,Y-H/2),W/2),alpha(X,Y),0)'[postAvatar]`);
        graph.push(`[${label}][postAvatar]overlay=x=${avatarX}:y=${avatarY}:repeatlast=1[postProfile]`);
        label = 'postProfile';
      }
      if (/^#[0-9a-f]{6}$/i.test(template.borderColor || '')) {
        filters.push(`drawbox=x=0:y=0:w=iw:h=ih:color=${template.borderColor.replace('#', '0x')}:t=11`);
      }
    }
    const fields = [
      ['handle', handle && `@${handle}`, nameX, usernameTop, 36, preset.text],
      ['hook', hook, inset, captionTop, 30, preset.text],
      ['mark', preset.mark, `w-${inset}-text_w`, nameTop, 38, preset.accent],
    ];
    for (const [key, value, x, y, size, ink] of fields) {
      if (!value) continue;
      const textPath = path.join(work, `post-${runId}-${key}.txt`);
      await fsp.writeFile(textPath, value, 'utf8');
      const font = path.join(fonts, 'Poppins.ttf');
      const boxed = template.textStyle === "boxed" && key !== "mark";
      const box = boxed ? ":box=1:boxcolor=0xEAF2FF:boxborderw=6" : "";
      filters.push(`drawtext=fontfile='${escapePath(font)}':textfile='${escapePath(textPath)}':expansion=none:fontsize=${size}:line_spacing=4:fontcolor=${boxed ? '0x12213A' : ink.replace('#', '0x')}:x=${x}:y=${y}${box}`);
    }
    graph.push(`[${label}]${filters.length ? filters.join(',') : 'null'}[vout]`);
    return inputIndex;
  }
  async function renderClipEdit(args) {
    const input = await file(args.path, ['.mp4']);
    const editorData = await clipEditorData(input);
    const settings = { ...args.settings };
    const nativeSource = settings.postTemplate ? await postTemplateSource(editorData) : null;
    const data = { ...editorData, ...nativeSource };
    if (Array.isArray(args.words)) {
      if (args.words.length > 10000) throw new Error('Transcript must contain at most 10000 words.');
      const cleanWord = word => { const text=String(word.text || '').trim().slice(0,200),start=Number(word.start),end=Number(word.end); if(!text || !Number.isFinite(start) || !Number.isFinite(end) || start<0 || end<=start || end>data.duration+.1)throw new Error('Transcript word timing is invalid.');return {text,start,end}; };
      data.words=args.words.map(cleanWord);
      if(!Array.isArray(args.lineGroups) || args.lineGroups.length>10000)throw new Error('Transcript lines are missing.');
      data.lineGroups=args.lineGroups.map(group=>({id:String(group.id),start:Number(group.start),end:Number(group.end),words:group.words.map(cleanWord)}));
      if(JSON.stringify(data.lineGroups.flatMap(group=>group.words))!==JSON.stringify(data.words))throw new Error('Transcript lines do not match word edits.');
    }
    const caption = settings.caption || {};
    const rt = runtime();
    const theme = caption.theme || data.theme || 'pop';
    await backendOptions.freePlan?.checkCaption(theme, THEMES);
    const work = path.join(path.dirname(input), '.editor-work');
    await fsp.mkdir(work, { recursive: true });
    const runId = randomUUID().slice(0, 8);
    const out = path.join(path.dirname(input), `${path.parse(input).name}-edited-${runId}.mp4`);
    const position = settings.globalCaptionPosition || caption.position || { x: 50, y: 62 };
    const captionOptions = { template: theme, width: data.width, height: data.height, fontFile: path.join(rt.pipeline, 'fonts', FONTS[theme] || 'Anton.ttf'), secondaryFontFile: theme === 'dual-line' ? path.join(rt.pipeline, 'fonts', 'Nunito.ttf') : undefined, primaryColor: color(caption.color), accentColor: color(caption.accentColor, '#FFD84A'), fontSize: clamp(caption.fontSize, 8, 300, 72) * data.height / 1080, verticalPosition: clamp(position.y, 0, 100, 62) / 100 };
    let engine;
    if (theme === 'none' || !data.words.length) {
      engine = null;
    } else if (theme.startsWith('capsnip:')) {
      engine = require('./typography.cjs');
      delete captionOptions.fontFile;
      captionOptions.fontSize = clamp(caption.fontSize, 8, 300, 72);
      captionOptions.globalCaptionPosition = position;
      captionOptions.linePositions = Object.fromEntries(Object.entries(settings.linePositions || {}).map(([key, value]) => [key.replace(/^line-/, ''), value]));
    } else {
      if (!THEMES.includes(theme)) throw new Error('Choose a supported caption style.');
      engine = require(path.join(rt.pipeline, 'ffmpeg-captions', 'engine.cjs'));
    }
    let filter = '';
    if (engine && !theme.startsWith('capsnip:') && Object.keys(settings.linePositions || {}).length) {
      filter = data.lineGroups.map(group => {
        const p = settings.linePositions[group.id] || position;
        const built = engine.buildCaptionFilter(group.words, { ...captionOptions, verticalPosition: clamp(p.y, 0, 100, 62) / 100 });
        return offsetFilter(built.filter, (clamp(p.x, 0, 100, 50) - 50) / 100 * data.width);
      }).filter(Boolean).join(',');
    } else if (engine) {
      const built = engine.buildCaptionFilter(data.words, captionOptions);
      filter = theme.startsWith('capsnip:') ? built.filter : offsetFilter(built.filter, (clamp(position.x, 0, 100, 50) - 50) / 100 * data.width);
    }
    for (const [index, text] of (settings.onScreenText || []).slice(0, 20).entries()) {
      const content = String(text.text || '').replace(/[\x00-\x1f]/g, ' ').slice(0, 500);
      if (!content) continue;
      const textPath = path.join(work, `overlay-${runId}-${index}.txt`);
      await fsp.writeFile(textPath, content, 'utf8');
      const font = path.join(rt.pipeline, 'fonts', EDITOR_TEXT_FONTS.has(text.font) ? `${text.font}.ttf` : FONTS[text.styleId] || 'Poppins.ttf');
      const size = Math.round(data.width * .055 * clamp(text.scale, .1, 5, 1));
      const x = clamp(text.position?.x, 0, 100, 50) / 100, y = clamp(text.position?.y, 0, 100, 25) / 100;
      const box = ['highlight-box', 'violet-pill', 'podcast'].includes(text.styleId) ? `:box=1:boxcolor=${text.styleId === 'violet-pill' ? '0x8B5CF6' : text.styleId === 'podcast' ? '0x161616' : '0x0F766E'}@.9:boxborderw=12` : '';
      filter += `${filter ? ',' : ''}drawtext=fontfile='${escapePath(font)}':textfile='${escapePath(textPath)}':expansion=none:fontcolor=${color(text.color).replace('#', '0x')}:fontsize=${size}:x='w*${x}-text_w/2':y='h*${y}-text_h/2':alpha=${clamp(text.opacity, 0, 1, 1)}${box}${enabled(text.range, data.duration)}`;
    }
    const logo = settings.logo;
    const trim = settings.trim ? timeRange(settings.trim, data.duration) : null;
    const outputDuration = trim ? trim.end - trim.start : data.duration;
    const graph = [];
    const command = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-progress', 'pipe:1', '-stats_period', '1', '-y', '-i', data.sourcePath];
    let inputIndex = 1;
    let videoInput = '0:v';
    const fx=[];
    if(settings.grade==='Vibrant')fx.push('eq=saturation=1.35');
    if(settings.grade==='Mono')fx.push('hue=s=0');
    if(settings.motion==='Push in')fx.push("scale=w='trunc(iw*(1+0.08*min(1,t/"+data.duration+"))/2)*2':h=-2:eval=frame,crop="+data.width+":"+data.height);
    if(settings.edgeFade){
      const d=Math.min(.35,outputDuration/2),at=trim?.start||0;
      fx.push('fade=t=in:st='+at+':d='+d,'fade=t=out:st='+(at+outputDuration-d)+':d='+d);
    }
    if(settings.frame==='White'||settings.frame==='Blue')fx.push('drawbox=x=0:y=0:w=iw:h=ih:color='+(settings.frame==='White'?'white':'0x1f66f4')+':t=iw/80');
    if(fx.length){graph.push('[0:v]'+fx.join(',')+'[styled]');videoInput='styled'}
    for (const [label, layer] of [['pipLayered', settings.pip], ['overlayLayered', settings.overlay]]) {
      if (!layer) continue;
      const info = await probeEditorLayer(layer.src, 'pip');
      command.push('-i', layer.src);
      graph.push(...pictureInPicture(layer, info, inputIndex++, data.width, data.height, data.duration, videoInput, label));
      videoInput = label;
    }
    graph.push(`[${videoInput}]${filter || 'null'}[captioned]`);
    if (logo?.src) {
      const logoPath = await validateLogo(logo.src);
      command.push('-loop', '1', '-framerate', '30', '-i', logoPath);
      const logoWidth = Math.round(data.width * clamp(logo.scale, 1, 80, 15) / 100);
      graph.push(`[${inputIndex++}:v]scale=${logoWidth}:-1,format=rgba,colorchannelmixer=aa=${clamp(logo.opacity, 0, 1, 1)}[logo]`);
      graph.push(`[captioned][logo]overlay=x='main_w*${clamp(logo.position?.x, 0, 100, 85) / 100}-overlay_w/2':y='main_h*${clamp(logo.position?.y, 0, 100, 15) / 100}-overlay_h/2':shortest=1${enabled(logo.range, data.duration)}[decorated]`);
    }
    const videoCut = trim ? `trim=start=${trim.start}:end=${trim.end},setpts=PTS-STARTPTS` : 'null';
    if (settings.postTemplate?.autoHook) {
      const candidates = (data.lineGroups ?? []).map(group => {
        const words = group.words.filter(word => !trim || (word.start >= trim.start && word.end <= trim.end));
        return words.map(word => word.text).join(' ').replace(/\s+/g, ' ').trim();
      }).filter(line => line.split(' ').length >= 3 && line.length <= 65);
      const score = line => (/[?!]$/.test(line) ? 10 : 0) + (/[.!?]$/.test(line) ? 5 : 0) + Math.min(line.split(' ').length, 9);
      const best = candidates.reduce((top, line) => !top || score(line) > score(top) ? line : top, '');
      const words = data.words.filter(word => !trim || (word.start >= trim.start && word.end <= trim.end));
      const fallback = words.slice(0, 10).map(word => word.text).join(' ').match(/^.{1,65}(?=\s|$)/u)?.[0];
      settings.postTemplate = { ...settings.postTemplate, resolvedHook: best || fallback || '' };
    }
    const decorated = logo?.src ? 'decorated' : 'captioned';
    if (settings.postTemplate) {
      inputIndex = await postTemplateFilter(settings.postTemplate, work, runId, path.join(rt.pipeline, 'fonts'), graph, command, inputIndex, decorated, videoCut);
    } else {
      graph.push(`[${decorated}]${videoCut}[vout]`);
    }
    const audio = [];
    for (const layer of (settings.audio || []).slice(0, 8)) {
      const media = await probeEditorLayer(layer.src, 'audio');
      command.push('-i', layer.src);
      audio.push({ layer, media, index: inputIndex++ });
    }
    const audioGraph = audio.length || settings.sourceVolume != null || trim
      ? audioFilters(audio, settings.sourceVolume, trim, await probe(data.sourcePath), data.duration)
      : [];
    graph.push(...audioGraph);
    const filterPath = path.join(work, `filters-${runId}.txt`);
    await fsp.writeFile(filterPath, graph.join(';'));
    command.push('-t', String(outputDuration), '-/filter_complex', filterPath, '-map', '[vout]', '-map', audioGraph.length ? '[finalAudio]' : '0:a?', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out);
    emit('pipeline-progress', 'Rendering your caption, logo and text changes…');
    await run(rt.ffmpeg, command, { track: true, idleTimeout: 180000, timeout: Math.max(600000, data.duration * 30000), logPath: path.join(work, `render-${runId}.log`), onLine: line => {
      const time = line.match(/^out_time_us=(\d+)/);
      if (time) {
        const fraction = Math.max(0, Math.min(1, Number(time[1]) / 1e6 / outputDuration));
        if (typeof args.onProgress === 'function') args.onProgress(fraction);
        else emit('pipeline-progress', `Rendering caption changes · ${Math.round(fraction * 100)}%`);
      } else if (!/^(frame|fps|stream_\d+_\d+_q|bitrate|total_size|out_time(?:_us|_ms)?|dup_frames|drop_frames|speed|progress)=/.test(line)) emit('pipeline-progress', line);
    } });
    await probe(out);
    await fsp.writeFile(`${out}.editor.json`, JSON.stringify({ ...editorData, words: data.words, lineGroups: data.lineGroups, settings }));
    grantPath(out);
    return out;
  }
  async function invoke(command, args = {}) {
    if (shuttingDown) throw new Error('Processing cancelled.');
    if (['read_clip_editor', 'render_clip_edit'].includes(command)) {
      await backendOptions.freePlan?.checkPreviewEditor?.();
    }
    switch (command) {
      case 'create_clips': return exclusive('create_clips', async () => {
        await backendOptions.freePlan?.checkCaption(args.captionTemplate, THEMES);
        if ((args.splitRegions?.length || args.customText?.text || args.logoPath || args.postTemplate || args.autoScreenText || args.sourceLayers?.pip || args.sourceLayers?.overlay || args.sourceLayers?.audio?.length) && (await backendOptions.freePlan?.status())?.paid===false) throw Error('Advanced settings require Premium.');
        const live = await readLiveProject(args.inputPath);
        return live ? generateLiveProject(args, live) : createClips(args);
      });
      case 'read_live_project': {
        const entries = await readLiveProject(args.path);
        return entries ? entries.map(entry => entry.offset) : null;
      }
      case 'recover_live_capture': return exclusive('capture_live', async () => {
        const folder = path.resolve(String(args.folder || ''));
        if (!path.isAbsolute(String(args.folder || ''))) throw new Error('Choose the folder containing the saved live moments.');
        return assembleLiveProject(folder);
      });
      case 'capture_live': return exclusive('capture_live', () => captureLive(args));
      case 'save_live_moment':
      case 'finish_live_capture': {
        const folder = liveCaptureFolder;
        if (!folder) return false;
        if (command === 'finish_live_capture') {
          await fsp.writeFile(path.join(folder, 'stop'), '');
          await stopChild(activeChild);
        } else await fsp.writeFile(path.join(folder, 'save-moment'), '');
        return true;
      }
      case 'download_youtube': return exclusive('download_youtube', () => downloadYoutube(args));
      case 'cancel_processing': return cancel();
      case 'cancel_download': return ['download_youtube', 'capture_live'].includes(activeKind) ? cancel() : null;
      case 'check_runtime': return ensureRuntime(true);
      case 'read_post_template_source':
      case 'read_clip_editor': {
        const version=++editorReadVersion;
        const task=editorReadQueue.catch(()=>{}).then(async()=>{
          if(version!==editorReadVersion)throw new Error('Clip selection changed.');
          if(activePromise)await activePromise.catch(()=>{});
          if(version!==editorReadVersion)throw new Error('Clip selection changed.');
          return exclusive(command, async () => {
            const clip = await clipEditorData(args.path);
            return command === 'read_post_template_source' ? postTemplateSource(clip) : clip;
          });
        });
        editorReadQueue=task.catch(()=>{});
        return task;
      }
      case 'render_clip_edit': return exclusive('render_clip_edit', () => renderClipEdit(args));
      case 'probe_video': return probe(args.path || args.inputPath);
      case 'source_still': {
        const input=await file(args.path,['.mp4','.mov','.mkv','.webm','.avi','.m4v']);
        const {execFile}=require('node:child_process');
        const bytes=await require('node:util').promisify(execFile)(runtime().ffmpeg,
          ['-nostdin','-v','error','-threads','1','-ss','0.25','-i',input,'-an','-vf','scale=720:404:force_original_aspect_ratio=decrease','-frames:v','1','-c:v','mjpeg','-q:v','3','-f','image2pipe','pipe:1'],
          {encoding:'buffer',windowsHide:true,timeout:8000,maxBuffer:2000000});
        return bytes.stdout.length?'data:image/jpeg;base64,'+bytes.stdout.toString('base64'):null;
      }
      case 'audio_library': return require('./audio-library.cjs')(rootDir,path.join(app.getPath('userData'),'audio-library'),process.env.SNIPAI_AUDIO_ORIGIN,!!args.remote);
      case 'probe_editor_layer': return probeEditorLayer(args.path, args.kind);
      case 'validate_post_template_logo': await validateLogo(args.path); return true;
      case 'read_preview_proxy': return readPreviewProxy(args);
      case 'read_timeline_waveform': return readTimelineWaveform(args);
      case 'cancel_timeline_waveform': waveformRequests.get(args.requestId)?.abort(); return null;
      case 'get_hardware_profile': {
        const rt = runtime();
        const result = await run(rt.python, [path.join(rt.pipeline, 'hardware_profile.py'), ...(args.forceDetect ? ['--force'] : [])], { env: environment(rt), timeout: 30000 });
        const json = result.stdout.split(/\r?\n/).find(s => s.startsWith('SNIP_AI_HARDWARE_PROFILE='));
        if (!json) throw new Error('Hardware detection did not return a profile.');
        return JSON.parse(json.slice('SNIP_AI_HARDWARE_PROFILE='.length));
      }
      case 'export_clips':
      case 'export_clips_detailed': {
        if (!Array.isArray(args.inputPaths) || !args.inputPaths.length) throw new Error('Select clips to export.');
        if (!path.isAbsolute(String(args.destinationDir || ''))) throw new Error('Choose an export folder.');
        await fsp.mkdir(args.destinationDir, { recursive: true });
        const exported = [], failed = [];
        for (const [index, source] of args.inputPaths.entries()) {
          try {
            const sourcePath = await file(source, ['.mp4']);
            let target = path.join(args.destinationDir, path.basename(sourcePath));
            if (path.resolve(target) !== sourcePath) {
              if (fs.existsSync(target)) target = path.join(args.destinationDir, `${path.parse(sourcePath).name}-${Date.now()}-${randomUUID().slice(0, 4)}.mp4`);
              await fsp.copyFile(sourcePath, target, fs.constants.COPYFILE_EXCL);
            }
            exported.push(target);
          } catch (error) {
            if (command === 'export_clips') throw error;
            failed.push({ index, name: path.basename(String(source)), error: error.message.split(/\r?\n/, 1)[0] });
          }
        }
        return command === 'export_clips_detailed' ? { exported, failed } : exported;
      }
      default: throw new Error(`Unsupported desktop command: ${command}`);
    }
  }
  return { invoke, cancel, shutdown, runtime, probe, isBusy: () => activeOperation };
}

module.exports = { createMediaBackend, THEMES, FONTS };
