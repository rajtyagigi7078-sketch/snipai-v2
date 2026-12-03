const { build } = require('./package.json');

module.exports = {
  ...build,
  appId: 'com.snipai.desktop.free',
  productName: 'Snip AI Free',
  directories: { output: '../../Snip-AI-3.5.0-free-release' },
  extraMetadata: { name: 'snip-ai-free', snipFreeEdition: true },
  extraResources: build.extraResources.map(resource => ({
    ...resource,
    from: process.env.SNIP_FREE_BUILD_RUNTIME || resource.from,
  })),
  files: [...build.files, '!electron/*.test.cjs', '!electron/*-e2e.cjs', '!electron/diagnose-*.cjs', '!electron/*-e2e.py', '!electron/test-*.py', '!electron/fixture-*.py'],
  win: { ...build.win, artifactName: 'Snip-AI-Free-${version}-Setup.${ext}' },
};
