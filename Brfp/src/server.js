// Kept so `node src/server.js` still works: it starts the API process only.
// The worker (src/worker.js) and mail ingestion (src/mailIngest.js) run separately.
require('./api');
