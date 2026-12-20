const axios = require('axios');

const gemini = axios.create({
  baseURL: 'https://api.gemini.com/v1',
  headers: {
    Authorization: `Bearer ${process.env.GEMINI_API_KEY}`,
    'Content-Type': 'application/json',
  },
});

module.exports = gemini;
