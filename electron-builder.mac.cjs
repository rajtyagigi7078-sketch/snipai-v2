const free = process.env.SNIP_MAC_EDITION === 'free';
const productName = free ? 'Snip AI Free' : 'Snip AI';

module.exports = {
  appId: free ? 'com.snipai.desktop.free' : 'com.snipai.desktop',
  productName,
  ...(free ? { extraMetadata: { name: 'snip-ai-free', snipFreeEdition: true } } : {}),
  directories: { output: 'release-mac' },
  electronDist: null,
  npmRebuild: false,
  files: ['dist/**/*', 'electron/**/*', 'package.json', '!node_modules/**/*'],
  asarUnpack: ['dist/assets/capsnip-typography/**/*'],
  extraResources: [{ from: '.build/macos-runtime', to: 'macos-runtime', filter: ['**/*', '!**/__pycache__/**', '!**/*.pyc'] }],
  mac: {
    icon: 'src-tauri/icons/icon.icns',
    category: 'public.app-category.video',
    target: ['dmg', 'zip'],
    identity: null,
    artifactName: (free ? 'Snip-AI-Free-' : 'Snip-AI-') + '${version}-mac-${arch}.${ext}',
    extendInfo: { NSHighResolutionCapable: true }
  },
  dmg: { title: productName, contents: [{ x: 130, y: 220 }, { x: 410, y: 220, type: 'link', path: '/Applications' }] }
};
