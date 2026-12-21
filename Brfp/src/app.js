require('dotenv').config();
const express = require('express');

const vendorRoutes = require('./routes/vendorRoutes');
const procurementRoutes = require('./routes/procurementRoutes');
const analysisRoutes = require('./routes/analysisRoutes');

const cors = require('cors');
const helmet = require('helmet');
const { corsOrigins } = require('./config/env');
const requestLogger = require('./middleware/requestLogger');
const { errorHandler, notFound } = require('./middleware/errorHandler');

const app = express();

// First, so every request (including rejected ones) gets an id and a log line.
app.use(requestLogger);

// Standard security headers (nosniff, frame protection, no X-Powered-By, ...).
app.use(helmet());

// Only the configured frontend origins may call the API from a browser. Before the body
// parser, so that its 400/413 errors also carry CORS headers and the frontend can read them.
const corsOptions = {
  origin: corsOrigins(),
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
  credentials: true,
};

app.use(cors(corsOptions));

// Express's default limit is also 100kb; stated here so it is a deliberate choice.
app.use(express.json({ limit: '100kb' }));

app.use('/api/v1', vendorRoutes);
app.use('/api/v1', procurementRoutes);
app.use('/api/v1', analysisRoutes);

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Must come after every route.
app.use(notFound);
app.use(errorHandler);

module.exports = app;
