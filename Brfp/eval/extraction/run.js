// Measures how accurately the AI extracts proposals (P1.12), with real Gemini calls:
//   npm run eval:extraction                      all example proposals
//   npm run eval:extraction -- --case 07-laptops-misleading-numbers
//   npm run eval:extraction -- --fresh           ask again, also for unchanged proposals
//   npm run eval:extraction -- --dry-run         read the documents only, no AI call
//   npm run eval:extraction -- --per-minute 4    start at most 4 AI calls a minute (free tier)
//
// Needs GEMINI_API_KEY in Brfp/.env. Each proposal goes through the app's own text extraction,
// prompt, gateway and checks; only the database is left out (ai_calls gets its rows if it is
// running). Answers are kept in eval/.cache by a hash of everything sent, so an unchanged
// proposal is not asked twice. A complete run is saved in results/, one file per prompt
// version and model.
require('dotenv').config({ quiet: true });
process.env.LOG_LEVEL = process.env.EVAL_LOG_LEVEL || 'silent'; // the report is the output

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { parseArgs } = require('node:util');
const { CASES, answers, loadCase } = require('./dataset');
const { scoreCase, summarizeScores } = require('./score');
const { report } = require('./report');
const { verifyExtraction } = require('../../src/services/extraction/verify');
const { extractProposal } = require('../../src/ai/prompts');
const { generate, jsonSchemaFor } = require('../../src/ai/client');
const { aiConfig } = require('../../src/ai/config');
const { sequelize } = require('../../src/config/db');

const CACHE_DIR = path.join(__dirname, '..', '.cache');
const RESULTS_DIR = path.join(__dirname, 'results');
const CONCURRENCY = 3;

const sha256 = (value) => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Everything that decides the answer: the prompt's text and schema too, so an edited prompt
// file is noticed even if its version was not changed.
function requestHash(input, model) {
  const { system, user, schema } = extractProposal.build(input);
  return sha256({
    model,
    temperature: extractProposal.temperature,
    system,
    user,
    schema: jsonSchemaFor(schema),
  });
}

// Spaces out the starts of AI calls by `gapMs`, for API keys with a requests-per-minute limit
// (Gemini's free tier allows 5). Retries and repairs inside generate() are extra requests, so
// stay a little under the limit. Cached answers do not wait.
let nextStart = 0;
async function waitTurn(gapMs) {
  if (!gapMs) return;
  const now = Date.now();
  const at = Math.max(now, nextStart);
  nextStart = at + gapMs;
  if (at > now) await new Promise((resolve) => setTimeout(resolve, at - now));
}

async function ask(input, model, { fresh, gapMs }) {
  const file = path.join(CACHE_DIR, `${requestHash(input, model)}.json`);
  if (!fresh && fs.existsSync(file))
    return { ...JSON.parse(fs.readFileSync(file, 'utf8')), cached: true };
  await waitTurn(gapMs);
  const started = Date.now();
  const { data, usage } = await generate({ prompt: extractProposal, input });
  const answer = { data, usage, latency_ms: Date.now() - started };
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(answer));
  return { ...answer, cached: false };
}

async function runCase(example, { model, fresh, gapMs, dryRun }) {
  const loaded = await loadCase(example);
  if (dryRun) return { id: loaded.id, pages: loaded.pages };
  try {
    const { data, ...call } = await ask(loaded.input, model, { fresh, gapMs });
    const rows = verifyExtraction(data, loaded);
    const scores = scoreCase(loaded.answer, rows).map((s) => ({ case_id: loaded.id, ...s }));
    return { id: loaded.id, scores, ...call };
  } catch (err) {
    return { id: loaded.id, error: err.code ?? err.name };
  }
}

// `limit` at a time, results in order.
async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: limit }, worker));
  return results;
}

function toResult(runs, model) {
  const scores = runs.flatMap((r) => r.scores);
  const sum = (key) => runs.reduce((n, r) => n + r.usage[key], 0);
  return {
    date: new Date().toISOString().slice(0, 10),
    prompt: `${extractProposal.id}@${extractProposal.version}`,
    model,
    dataset: sha256([CASES, answers]).slice(0, 12), // results are comparable only when equal
    proposals: runs.length,
    answers_checked_by_a_person: runs.filter((r) => answers[r.id].checked_by).length,
    input_tokens: sum('input_tokens'),
    output_tokens: sum('output_tokens'),
    average_seconds: Number(
      (runs.reduce((n, r) => n + r.latency_ms, 0) / runs.length / 1000).toFixed(1)
    ),
    ...summarizeScores(scores),
    mistakes: scores
      .filter((s) => s.outcome !== 'correct')
      .map(({ case_id, label, outcome, expected, got, misleading }) => ({
        case_id,
        label,
        outcome,
        expected,
        got,
        misleading,
      })),
  };
}

async function main() {
  const { values: options } = parseArgs({
    options: {
      case: { type: 'string' },
      fresh: { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      'per-minute': { type: 'string' },
    },
  });
  const perMinute = options['per-minute'] === undefined ? null : Number(options['per-minute']);
  if (perMinute !== null && !(perMinute > 0))
    throw new Error('--per-minute must be a number above 0');
  const gapMs = perMinute ? Math.ceil(60000 / perMinute) : 0;
  const examples = options.case ? CASES.filter((c) => c.id === options.case) : CASES;
  if (!examples.length) throw new Error(`No example proposal is called "${options.case}"`);

  const { apiKey, model } = aiConfig();
  const dryRun = options['dry-run'];
  if (!dryRun && (!apiKey || apiKey === 'your_gemini_api_key'))
    throw new Error('Set GEMINI_API_KEY in Brfp/.env first (or use --dry-run)');

  const runs = await mapLimit(examples, CONCURRENCY, (example) =>
    runCase(example, { model, fresh: options.fresh, gapMs, dryRun })
  );
  if (dryRun) {
    for (const { id, pages } of runs)
      console.log(
        `${id}: ${pages.length} page(s), ${pages.reduce((n, p) => n + p.content.length, 0)} characters`
      );
    return;
  }

  const failed = runs.filter((r) => r.error);
  for (const { id, error } of failed) console.error(`${id}: no result (${error})`);
  const done = runs.filter((r) => !r.error);
  if (done.length) {
    const result = toResult(done, model);
    console.log(report(result));
    console.log(
      `${done.filter((r) => r.cached).length} of ${done.length} answers came from the cache.`
    );
    if (!failed.length && !options.case) {
      const name = `${extractProposal.version}_${model.replace(/[^\w.-]/g, '-')}.json`;
      fs.mkdirSync(RESULTS_DIR, { recursive: true });
      fs.writeFileSync(path.join(RESULTS_DIR, name), `${JSON.stringify(result, null, 2)}\n`);
      console.log(`Saved as eval/extraction/results/${name}`);
    }
  }
  if (failed.length) {
    console.error('Not saved: a result must cover every proposal.');
    process.exitCode = 1;
  }
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => sequelize.close());
