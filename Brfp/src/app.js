require('dotenv').config();
const express = require('express');

const vendorRoutes = require('./routes/vendorRoutes');
const procurementRoutes = require('./routes/procurementRoutes');
const analysisRoutes = require('./routes/analysisRoutes');

const cors = require('cors');

const app = express();

app.use(express.json());

const corsOptions = {
  origin: 'http://localhost:5173',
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
