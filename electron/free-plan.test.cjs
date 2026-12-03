'use strict';

const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { createFreePlan } = require('./free-plan.cjs');

test('free link and generation limits survive restart and reset after 24 hours', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'snip-free-quota-'));
  try {
    let now = Date.UTC(2026, 11, 3, 23);
    let paid = false;
    const plan = () => createFreePlan(profile, async () => paid, () => new Date(now));
    const initial = plan();
    await initial.checkCaption('pop', ['pop']);
    await initial.checkCaption('none', []);
    await assert.rejects(initial.checkCaption('extra-style', ['pop']), /locked/);
    await assert.rejects(initial.checkPreviewEditor(), /locked/);
    await Promise.all(Array.from({ length: 10 }, () => initial.useLink()));
    await Promise.all(Array.from({ length: 10 }, () => initial.useGeneration()));
    const restarted = plan();
    assert.deepEqual(await restarted.status(), { paid: false, remaining: 0, generationsRemaining: 0 });
    now += 23 * 60 * 60 * 1000;
    await assert.rejects(restarted.useLink(), /10 free link imports in the last 24 hours/);
    await assert.rejects(restarted.useGeneration(), /10 free generations in the last 24 hours/);
    now += 60 * 60 * 1000;
    assert.deepEqual(await restarted.status(), { paid: false, remaining: 10, generationsRemaining: 10 });
    paid = true;
    await restarted.checkPreviewEditor();
    await restarted.checkCaption('extra-style', ['pop']);
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
});
