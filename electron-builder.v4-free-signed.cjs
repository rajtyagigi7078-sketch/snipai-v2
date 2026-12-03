const free = require('./electron-builder.free.cjs');
module.exports = {
  ...free,
  directories: { output: '../../Snip-AI-4.0.0-free-verified' },
  forceCodeSigning: true,
  win: {
    ...free.win,
    signExts: ['!VC_redist.x64.exe'],
    signtoolOptions: { certificateSubjectName: 'Snip AI Windows Release' },
  },
};
