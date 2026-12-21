require('dotenv').config();
const express = require('express');

const vendorRoutes = require('./routes/vendorRoutes');
const procurementRoutes = require('./routes/procurementRoutes');
const analysisRoutes = require('./routes/analysisRoutes');

const cors = require('cors');
const helmet = require('helmet');
const { corsOrigins } = require('./config/env');

const app = express();

// Standard security headers (nosniff, frame protection, no X-Powered-By, ...).
app.use(helmet());

// Express's default limit is also 100kb; stated here so it is a deliberate choice.
app.use(express.json({ limit: '100kb' }));

// Only the configured frontend origins may call the API from a browser.
const corsOptions = {
  origin: corsOrigins(),
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
  credentials: true,
};

app.use(cors(corsOptions));
app.use('/api/v1', vendorRoutes);
app.use('/api/v1', procurementRoutes);
app.use('/api/v1', analysisRoutes);

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

module.exports = app;
