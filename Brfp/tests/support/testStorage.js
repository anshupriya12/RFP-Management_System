// The folder integration tests store received emails and attachments in (STORAGE_DIR).
// Emptied at the start of each run (integrationGlobalSetup.js).
const os = require('os');
const path = require('path');

module.exports = { TEST_STORAGE_DIR: path.join(os.tmpdir(), 'rfp-test-storage') };
