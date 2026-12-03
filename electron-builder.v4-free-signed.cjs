const free = require('./electron-builder.free.cjs');
module.exports = {
  ...free,
  directories: { output: '../../Snip-AI-4.0.0-free-release' },
  forceCodeSigning: true,
  win: {
    ...free.win,
    signtoolOptions: { certificateSubjectName: 'Snip AI Windows Release' },
  },
};
