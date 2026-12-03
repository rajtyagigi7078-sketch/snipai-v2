'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const runner = require('./process-runner.cjs');

test('editor checks caption access before rendering and exports allowed edits', async t => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'snip-editor-save-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));

  const mac = process.platform === 'darwin';
  for (const name of ['pipeline/pipeline_runner.py', mac ? 'python/bin/python3' : 'python/python.exe',
    mac ? 'node/bin/node' : 'node/node.exe', mac ? 'ffmpeg/ffmpeg' : 'ffmpeg/ffmpeg.exe',
    mac ? 'ffmpeg/ffprobe' : 'ffmpeg/ffprobe.exe']) {
    const target = path.join(folder, name);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, '');
  }

  const input = path.join(folder, 'clip.mp4');
  await fs.writeFile(input, 'source clip');
  await fs.writeFile(input + '.editor.json', JSON.stringify({
    sourcePath: input, width: 640, height: 360, duration: 2, words: [], lineGroups: [],
  }));

  let renderCount = 0;
  let renderInput;
  t.mock.method(runner, 'runProcess', async (executable, args) => {
    if (path.basename(executable).startsWith('ffprobe')) {
      return { stdout: JSON.stringify({
        format: { duration: '2' },
        streams: [{ codec_type: 'video', width: 640, height: 360 }, { codec_type: 'audio' }],
      }) };
    }
    renderCount++;
    renderInput = args[args.indexOf('-i') + 1];
    await fs.writeFile(args.at(-1), 'edited clip');
    return { stdout: '' };
  });
  const { createMediaBackend } = require('./media.cjs');
  const checked = [];
  const backend = createMediaBackend({
    runtimeRoot: folder, userData: folder, downloads: folder,
    freePlan: {
      async checkCaption(theme) {
        checked.push(theme);
        if (theme.startsWith('capsnip:')) throw new Error('Typography captions are locked.');
      },
    },
  });
  t.after(() => backend.shutdown());

  const save = theme => backend.invoke('render_clip_edit', { path: input, settings: { caption: { theme } } });
  await assert.rejects(save('capsnip:spotlight-caps'), /Typography captions are locked/);
  assert.equal(renderCount, 0);

  const edited = await save('pop');
  const result = await backend.invoke('export_clips_detailed', {
    inputPaths: [edited], destinationDir: path.join(folder, 'export'),
  });
  assert.deepEqual(checked, ['capsnip:spotlight-caps', 'pop']);
  assert.equal(renderCount, 1);
  assert.deepEqual(result.failed, []);
  assert.equal(await fs.readFile(result.exported[0], 'utf8'), 'edited clip');

  // Older split clips record their framing in the job manifest.
  await fs.writeFile(path.join(folder, 'electron-job.json'), JSON.stringify({ splitRegions: [{}, {}] }));
  const templated = await backend.invoke('render_clip_edit', {
    path: input, settings: { caption: { theme: 'pop' }, postTemplate: { id: 'x-dark' } },
  });
  assert.equal(renderInput, input);
  const editorData = await backend.invoke('read_clip_editor', { path: templated });
  assert.equal(editorData.splitFramed, true);
});
