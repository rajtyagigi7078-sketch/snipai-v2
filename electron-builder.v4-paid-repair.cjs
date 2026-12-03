const signed = require('./electron-builder.signed.cjs');
module.exports = {
  ...signed,
  extraMetadata: { version: '4.0.1' },
  directories: { output: '../../Snip-AI-4.0.1-paid-verified' },
};
