'use strict';

const clamp = (value, min, max, fallback) => Number.isFinite(Number(value))
  ? Math.max(min, Math.min(max, Number(value))) : fallback;
const even = number => Math.max(2, Math.round(number / 2) * 2);
const seconds = number => Number(number.toFixed(6));

function timeRange(request, duration) {
  const start = seconds(clamp(request?.start, 0, duration, 0));
  const end = seconds(clamp(request?.end, start, duration, duration));
  if (!(end > start)) throw new Error('The timeline range must end after it starts.');
  return { start, end };
}

function enabled(range, duration) {
  if (!range) return '';
  const { start, end } = timeRange(range, duration);
  return `:enable='gte(t,${start})*lt(t,${end})'`;
}

function cover(width, height, crop, zoom) {
  const x = clamp(crop?.x, 0, 100, 50) / 100;
  const y = clamp(crop?.y, 0, 100, 50) / 100;
  const scale = clamp(zoom, 1, 20, 1);
  const aspect = width / height;
  const cropWidth = `max(2,trunc(min(iw,ih*${aspect})/${scale}/2)*2)`;
  const cropHeight = `max(2,trunc(min(ih,iw/${aspect})/${scale}/2)*2)`;
  return `crop=w='${cropWidth}':h='${cropHeight}':x='(iw-ow)*${x}':y='(ih-oh)*${y}':exact=1,scale=${width}:${height},setsar=1`;
}

const masks = {
  circle: 'lte(pow(X-W/2,2)+pow(Y-H/2,2),pow(W/2,2))',
  diamond: 'lte(abs(X-W/2)+abs(Y-H/2),W/2)',
  rounded: 'lte(pow(max(abs(X-W/2)-0.34*W,0),2)+pow(max(abs(Y-H/2)-0.34*H,0),2),pow(0.16*W,2))',
};

function pictureInPicture(layer, info, index, width, height, duration, base = '0:v', output = 'layered') {
  const offset = seconds(clamp(layer.offset, 0, info.duration, 0));
  const range = timeRange(layer, duration);
  range.end = Math.min(range.end, seconds(range.start + info.duration - offset));
  if (range.end <= range.start) throw new Error('The overlay video has no frames in its selected range.');
  const enable = enabled(range, duration);
  const timeline = `trim=start=${offset}:duration=${seconds(range.end - range.start)},setpts=PTS-STARTPTS+${range.start}/TB`;
  if (layer.shape === 'split') {
    const top = Math.min(height - 2, even(height * clamp(layer.split, 15, 85, 42) / 100));
    return [
      `[${base}]split=2[pipBackground][pipBase]`,
      `[pipBase]${cover(width, height - top)}[pipBottom]`,
      `[${index}:v]${timeline},${cover(width, top, layer.crop, layer.zoom)}[pipTop]`,
      `[pipBackground][pipBottom]overlay=0:${top}${enable}[pipLower]`,
      `[pipLower][pipTop]overlay=0:0:eof_action=pass:repeatlast=0${enable}[${output}]`,
    ];
  }
  const size = even(width * clamp(layer.scale, 10, 90, 32) / 100);
  const mask = Object.hasOwn(masks, layer.shape) ? masks[layer.shape] : null;
  const alpha = mask ? `,format=yuva444p,geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='255*${mask}'` : '';
  const x = clamp(layer.position?.x, 0, 100, 78) / 100;
  const y = clamp(layer.position?.y, 0, 100, 22) / 100;
  return [
    `[${index}:v]${timeline},${cover(size, size, layer.crop, layer.zoom)}${alpha}[pipVideo${index}]`,
    `[${base}][pipVideo${index}]overlay=x='main_w*${x}-overlay_w/2':y='main_h*${y}-overlay_h/2':eof_action=pass:repeatlast=0${enable}[${output}]`,
  ];
}

function audioFilters(audio, originalVolume, trim, info, duration) {
  if (audio.length === 0 && originalVolume == null && !trim) return [];
  const volume = clamp(originalVolume, 0, 100, 100) / 100;
  const filters = [info.hasAudio
    ? `[0:a]asetpts=PTS-STARTPTS,volume=${volume}[sourceAudio]`
    : `anullsrc=r=48000:cl=stereo,atrim=duration=${duration}[sourceAudio]`];
  const inputs = ['[sourceAudio]'];
  for (const { layer, media, index } of audio) {
    const { start, end } = timeRange(layer, duration);
    const offset = seconds(clamp(layer.offset, 0, media.duration, 0));
    const length = seconds(Math.min(end - start, media.duration - offset));
    if (length <= 0) throw new Error('An audio layer has no sound in its selected range.');
    const gain = clamp(layer.volume, 0, 100, 45) / 100;
    filters.push(`[${index}:a]atrim=start=${offset}:duration=${length},asetpts=PTS-STARTPTS,volume=${gain},adelay=${Math.round(start * 1000)}:all=1[trackAudio${index}]`);
    inputs.push(`[trackAudio${index}]`);
  }
  const mix = inputs.length > 1 ? `amix=inputs=${inputs.length}:duration=first:normalize=0,alimiter=limit=0.95:level=0:latency=1` : 'anull';
  const cut = trim ? `,atrim=start=${trim.start}:end=${trim.end},asetpts=PTS-STARTPTS` : '';
  filters.push(`${inputs.join('')}${mix}${cut}[finalAudio]`);
  return filters;
}

module.exports = { timeRange, enabled, pictureInPicture, audioFilters };
