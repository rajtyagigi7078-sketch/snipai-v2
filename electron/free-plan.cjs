'use strict';

const { readFile, writeFile, rename, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');

const LIMIT = 10;
const WINDOW_MS = 24 * 60 * 60 * 1000;
const UPGRADE_MESSAGE = 'Unlock in just ₹99';

function createFreePlan(profile, hasLicense, now = () => new Date()) {
  const ledger = join(profile, 'free-link-usage.json');
  let pending = Promise.resolve();

  async function readUsage(time) {
    try {
      const data = JSON.parse(await readFile(ledger, 'utf8'));
      if (Array.isArray(data.links) && Array.isArray(data.generations)) {
        const active = entries => entries.filter(stamp => {
          if (!Number.isSafeInteger(stamp) || stamp < 0) throw new Error('Invalid quota timestamp');
          return stamp > time - WINDOW_MS;
        }).sort((a, b) => a - b);
        return { links: active(data.links), generations: active(data.generations) };
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(data.day) || !Number.isInteger(data.used) || data.used < 0) {
        throw new Error('Invalid previous link usage');
      }
      const dayStart = new Date(data.day + 'T00:00:00').getTime();
      return { links: dayStart > time - WINDOW_MS ? Array(Math.min(data.used, LIMIT)).fill(dayStart) : [], generations: [] };
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('Could not read the free edition limits. Please contact Snip AI support.', { cause: error });
      return { links: [], generations: [] };
    }
  }

  async function status() {
    if (await hasLicense()) return { paid: true, remaining: null, generationsRemaining: null };
    const { links, generations } = await readUsage(now().getTime());
    return { paid: false, remaining: Math.max(0, LIMIT - links.length), generationsRemaining: Math.max(0, LIMIT - generations.length) };
  }

  function consume(kind, label) {
    const operation = pending.then(async () => {
      if (await hasLicense()) return;
      const time = now().getTime();
      const usage = await readUsage(time);
      if (usage[kind].length >= LIMIT) {
        throw new Error(`You have used all 10 free \${label} in the last 24 hours. \${UPGRADE_MESSAGE}.`);
      }
      usage[kind].push(time);
      const temporary = `\${ledger}.\${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, JSON.stringify(usage));
        await rename(temporary, ledger);
      } finally {
        await rm(temporary, { force: true });
      }
    });
    pending = operation.catch(() => {});
    return operation;
  }

  async function checkCaption(theme, included) {
    if (theme && theme !== 'none' && !included.includes(theme) && !(await hasLicense())) {
      throw new Error(`This caption style is locked. \${UPGRADE_MESSAGE}.`);
    }
  }

  async function checkPreviewEditor() {
    if (!(await hasLicense())) throw new Error(`Preview editor is locked. \${UPGRADE_MESSAGE}.`);
  }

  return { status, useLink: () => consume('links', 'link imports'), useGeneration: () => consume('generations', 'generations'), checkCaption, checkPreviewEditor };
}

module.exports = { createFreePlan };
