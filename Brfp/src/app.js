require('dotenv').config();
const express = require('express');

// Associations between models (e.g. RFP → replies), which the routes rely on.
require('./models/index');

const vendorRoutes = require('./routes/vendorRoutes');
const rfpRoutes = require('./routes/rfpRoutes');
const analysisRoutes = require('./routes/analysisRoutes');
const authRoutes = require('./routes/authRoutes');
const userRoutes = require('./routes/userRoutes');
const documentRoutes = require('./routes/documentRoutes');
const proposalRoutes = require('./routes/proposalRoutes');
const { sessionMiddleware } = require('./config/session');
const { requireAuth, requireXhr } = require('./middleware/auth');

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
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  credentials: true,
};

app.use(cors(corsOptions));

// Express's default limit is also 100kb; stated here so it is a deliberate choice.
app.use(express.json({ limit: '100kb' }));

// Public: no session needed.
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.use(sessionMiddleware);
app.use(requireXhr);

// Login, logout and "who am I" (login is the only API route that works without a session).
app.use('/api/v1', authRoutes);

// Everything below needs a logged-in user; each route also states which roles may use it.
app.use('/api/v1', requireAuth);
app.use('/api/v1', vendorRoutes);
app.use('/api/v1', rfpRoutes);
app.use('/api/v1', analysisRoutes);
app.use('/api/v1', userRoutes);
app.use('/api/v1', documentRoutes);
app.use('/api/v1', proposalRoutes);

// Must come after every route.
app.use(notFound);
app.use(errorHandler);

module.exports = app;
