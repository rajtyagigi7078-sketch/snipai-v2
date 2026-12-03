'use strict';

function timestamp(value) {
  if (!/^\d+(?::[0-5]?\d){0,2}(?:\.\d+)?$/.test(value)) return NaN;
  return value.split(':').reduce((seconds, part) => seconds * 60 + Number(part), 0);
}

function manualStarts(input, duration, count) {
  const fields = String(input || '').split(',').map(value => value.trim()).filter(Boolean);
  const starts = fields.map(timestamp);
  if (starts.length > count || starts.some(start => !Number.isFinite(start) || start < 0 || start >= duration)) {
    throw new Error('Enter up to ' + count + ' replay timestamps before the end of the video. Use HH:MM:SS or seconds.');
  }
  return starts;
}

function replayWindows({ chat, transcript, starts, duration, count, seconds, chatOnly = false }) {
  const bins = new Map();
  const bucket = time => {
    const key = Math.floor(time / 10);
    if (!bins.has(key)) bins.set(key, { key, authors: new Set(), words: 0, hook: false });
    return bins.get(key);
  };
  if (!starts.length) {
    for (const line of chat.split(/\r?\n/)) {
      if (!line.includes('videoOffsetTimeMsec')) continue;
      try {
        const record = JSON.parse(line);
        const actions = record.replayChatItemAction
          ? [record.replayChatItemAction] : (record.actions || []).map(action => action.replayChatItemAction).filter(Boolean);
        for (const action of actions) {
          const time = Number(action.videoOffsetTimeMsec) / 1000;
          if (Number.isFinite(time) && time >= 0 && time < duration) {
            for (const item of action.actions || []) {
              const chatItem = item.addChatItemAction?.item;
              const message = chatItem?.liveChatTextMessageRenderer || chatItem?.liveChatPaidMessageRenderer;
              if (message?.authorExternalChannelId) bucket(time).authors.add(message.authorExternalChannelId);
            }
          }
        }
      } catch { /* Ignore malformed or incomplete chat records. */ }
    }
    const seen = new Map();
    for (const block of transcript.split(/\r?\n\s*\r?\n/)) {
      const match = block.match(/^((?:\d+:)?\d{2}:\d{2}\.\d{3})[ \t]+-->[^\r\n]*\r?\n([\s\S]+)/m);
      if (!match) continue;
      const time = timestamp(match[1]);
      const phrase = match[2].replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
      if (!phrase || !Number.isFinite(time) || time >= duration || time - (seen.get(phrase) ?? -Infinity) < 20) continue;
      seen.set(phrase, time);
      const signal = bucket(time);
      signal.words += phrase.split(' ').length;
      signal.hook ||= /[?!]|\b(?:wait|finally|watch this|can't believe|what happened|comeback|no way|ruk|dekho|kya)\b|अरे|देखो|क्या/iu.test(phrase);
    }
  }

  const candidates = starts.length ? starts.map(time => ({ time, score: 1 })) : [...bins.values()].map(signal => {
    let nearbyChat = 0;
    for (let delta = -6; delta <= 6; delta++) {
      if (Math.abs(delta) > 1) nearbyChat += bins.get(signal.key + delta)?.authors.size || 0;
    }
    const chatRate = signal.authors.size;
    const spike = chatRate >= 3 ? Math.max(0, chatRate / (2 + nearbyChat / 10) - 1) : 0;
    return {
      time: signal.key * 10 - (spike ? seconds / 3 : 4),
      spike,
      score: Math.min(10, spike) + (signal.words >= 4 ? Math.min(2, signal.words / 16) + Number(signal.hook) : 0),
    };
  }).filter(candidate => chatOnly ? candidate.spike > 0 : candidate.score > 0)
    .sort((a, b) => Number(b.spike > 0) - Number(a.spike > 0) || b.score - a.score);
  const selected = [];
  const length = Math.min(duration, seconds);
  for (const { time } of candidates) {
    const start = starts.length ? time : Math.max(0, Math.min(time, duration - length));
    const end = Math.min(duration, start + seconds);
    if (end - start + .001 < seconds || selected.some(window => start < window.end && end > window.start)) continue;
    selected.push({ start, end });
    if (selected.length === count) break;
  }
  return selected.sort((a, b) => a.start - b.start);
}

module.exports = { manualStarts, replayWindows };
