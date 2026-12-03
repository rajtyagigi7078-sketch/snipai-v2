'use strict';

const { readFile, writeFile, rename, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');

const DAILY_LINK_LIMIT = 10;
const UPGRADE_MESSAGE = 'Unlock in just ₹99';

function createFreePlan(profile, hasLicense, now = () => new Date()) {
  const ledger = join(profile, 'free-link-usage.json');
  let pending = Promise.resolve();

  async function readUsage() {
    const date = now();
    const today = [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, '0'),
      String(date.getDate()).padStart(2, '0'),
    ].join('-');
    try {
      const { day, used } = JSON.parse(await readFile(ledger, 'utf8'));
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isInteger(used) || used < 0) {
        throw new Error('Invalid daily link usage.');
      }
      if (day >= today) return { day, used };
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('Could not read the daily link counter. Please contact Snip AI support.', { cause: error });
    }
    return { day: today, used: 0 };
  }

  async function status() {
    if (await hasLicense()) return { paid: true, remaining: null };
    const { used } = await readUsage();
    return { paid: false, remaining: Math.max(0, DAILY_LINK_LIMIT - used) };
  }

  function useLink() {
    const operation = pending.then(async () => {
      if (await hasLicense()) return;
      const usage = await readUsage();
      if (usage.used >= DAILY_LINK_LIMIT) {
        throw new Error(`You have used all 10 free YouTube links today. Try again tomorrow or upgrade. ${UPGRADE_MESSAGE}.`);
      }
      const temporary = `${ledger}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, JSON.stringify({ ...usage, used: usage.used + 1 }));
        await rename(temporary, ledger);
      } finally {
        await rm(temporary, { force: true });
      }
    });
    pending = operation.catch(() => {});
    return operation;
  }

  async function checkCaption(theme) {
    if (String(theme).startsWith('capsnip:') && !(await hasLicense())) {
      throw new Error(`Typography captions are locked. ${UPGRADE_MESSAGE}.`);
    }
  }

  async function checkPreviewEditor() {
    if (!(await hasLicense())) throw new Error(`Preview editor is locked. ${UPGRADE_MESSAGE}.`);
  }

  return { status, useLink, checkCaption, checkPreviewEditor };
}

module.exports = { createFreePlan };
