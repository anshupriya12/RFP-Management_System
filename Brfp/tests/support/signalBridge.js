// Test-only wrapper: runs a backend entry file and lets the test deliver SIGTERM over IPC,
// which works on Windows too (see processRunner.js). Also reports which src/ modules loaded.
const path = require('path');

process.on('message', (message) => {
  if (message.type === 'signal') process.emit(message.signal);
  if (message.type === 'modules') {
    const src = path.join(__dirname, '../../src') + path.sep;
    const modules = Object.keys(require.cache)
      .filter((file) => file.startsWith(src))
      .map((file) => file.slice(src.length).split(path.sep).join('/'));
    process.send({ modules });
  }
});

// The IPC channel would keep the process alive after shutdown; the entry exits on its own.
process.channel?.unref();

require(process.argv[2]);
