# AI-Powered RFP Management and Vendor Evaluation System

<img width="938" height="412" alt="RFP Management System" src="https://github.com/user-attachments/assets/0746c468-5e52-4a0a-bc4f-a4833453b924" />

A web application that takes a procurement request from a buyer's plain-language need to a documented decision: it drafts the Request for Proposal (RFP), emails it to vendors, collects their replies from a mailbox, extracts the facts of each proposal with their evidence, and compares the proposals with transparent, deterministic scoring.

## The problem

Buying through an RFP is slow and hard to get right:

- **Writing the RFP** takes time, and requirements are often vague ("good performance") instead of measurable ("at least 32 GB RAM").
- **Vendors reply by email** in every format: a few lines of text, a PDF quotation, a Word proposal, an Excel price sheet. Someone has to collect them and copy the figures into a comparison by hand.
- **Copying makes mistakes.** A subtotal is taken for the total, `69.912,50` is read as 69.9, a price changed in a later email is missed.
- **Comparing is inconsistent.** Weights, units (weeks or days, months or years) and taxes are handled differently each time, so the result is hard to repeat or justify.
- **Decisions must be defensible.** In procurement, every award has to be explained and auditable later.

Simply asking an AI chatbot "which vendor is best?" does not solve this: its answer cannot be checked, it can invent figures, and a vendor's document can contain hidden instructions aimed at the AI.

## The solution

The system covers the whole workflow, on one principle: **the AI reads, code decides, people approve.**

1. **Create.** The buyer describes the need in plain language. Gemini drafts a structured RFP (sections, measurable requirements, evaluation weights) and asks clarifying questions. The buyer edits and approves it; nothing is sent before approval.
2. **Send.** The approved RFP is emailed to the selected vendors. Vendors need no account: they simply reply by email.
3. **Collect.** The company mailbox is watched. Each reply is matched to the invitation it answers, the sender is checked, and attachments are accepted by their real content (PDF, Word, Excel, CSV, images), never by their file name. The text of every document is read page by page, sheet range by sheet range.
4. **Extract with evidence.** Gemini extracts the commercial terms (price, tax, delivery, warranty, payment terms, validity, line items) and the vendor's answer to each requirement. Every value must come with the page and the vendor's exact words. Code then checks each quote against the document and marks the value as verified, not found, inconsistent or not stated. Uncertain data is never shown as verified.
5. **Review.** A person confirms or corrects each value next to the highlighted source text. The AI's original value is kept, and every change is logged.
6. **Evaluate.** Code, not the AI, scores the reviewed proposals: a mandatory requirement not met disqualifies; the others get a 0–100 score per criterion by fixed formulas, a weighted total and a rank. Every score shows its calculation, and a close result is flagged for a person. A "what if" panel shows whether the ranking would change with other weights, and a printable report documents the whole comparison.
7. **Decide.** A buyer awards the recommended proposal, awards another one with a written reason, rejects all, or asks for new bids. The decision is final and recorded in an append-only history of who did what, when and why.

**Built to be trusted:**

- Login with roles (admin, buyer, evaluator); every route checks the user's role.
- Vendor text is treated as data: it is kept apart from the AI's instructions, and the AI never produces a score or ranking.
- Uploaded files are parsed in a separate process with memory and time limits.
- Every important action is written to an audit log that cannot be edited.
- Extraction accuracy is measured against hand-checked example proposals (`npm run eval:extraction`).
- Secrets live only in environment variables, never in the code.

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 19, TypeScript, Vite, Tailwind CSS 4, React Router 7, Axios |
| Backend | Node.js 20, Express 5, Zod (validation), Pino (logging), Helmet, express-session |
| Database | PostgreSQL 16 (with pgvector), Sequelize 6, Umzug migrations |
| Background jobs | Redis 7, BullMQ |
| AI | Google Gemini through `@google/genai`, with structured JSON output |
| Email | Nodemailer (SMTP, sending), ImapFlow + Mailparser (IMAP, receiving) |
| Documents | pdf.js (PDF), Mammoth (Word), read-excel-file (Excel), csv-parse (CSV) |
| Testing | Jest + Supertest (backend), Vitest + Testing Library (frontend) |
| Infrastructure | Docker Compose, GitHub Actions |

## Setup

### Prerequisites

- **Node.js 20** and npm
- **pnpm 9** for the frontend (run `corepack enable` once, and the version pinned in `frfp/package.json` is used)
- **Docker Desktop**, for PostgreSQL and Redis
- **A mailbox with SMTP and IMAP access**, for sending RFPs and receiving replies (for Gmail: turn on 2-step verification and create an app password)
- **A Google Gemini API key**, from Google AI Studio

### 1. Start PostgreSQL and Redis

From the repository root:

```bash
docker compose up -d
```

Wait until `docker compose ps` shows both services as healthy.

### 2. Configure and install the backend

```bash
cd Brfp
cp .env.example .env
npm install
```

Open `Brfp/.env` and fill in:

| Setting | What to put |
|---|---|
| `GEMINI_API_KEY` | Your Gemini API key |
| `SMTP_USER`, `SMTP_PASS` | The mailbox address and its app password (sending) |
| `IMAP_USER`, `IMAP_PASS` | The same mailbox (receiving) |
| `SESSION_SECRET` | A long random string, for example from `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |

The database and Redis settings already match `docker-compose.yml`. Every other setting is optional and explained in `.env.example`. **Never commit `.env` files**: git ignores them, and only the `.env.example` templates belong in the repository.

### 3. Create the database tables and the first user

```bash
npm run db:migrate
npm run user:create -- --email you@company.example --name "Your Name" --role admin
```

The password is asked at a hidden prompt (at least 12 characters). Admins can add more users the same way or through the API.

| Role | Can |
|---|---|
| `admin` | Everything, including managing users |
| `buyer` | Manage vendors; create, approve and send RFPs; review proposals; evaluate; decide |
| `evaluator` | Read RFPs; review proposals; run evaluations and "what if" comparisons; read decisions |

### 4. Start the backend

The backend is one codebase with three processes. Run each in its own terminal, in `Brfp/`:

| Process | Command | What it does |
|---|---|---|
| API | `npm run dev` | The HTTP API used by the frontend |
| Worker | `npm run dev:worker` | Drafts RFPs, sends emails, reads documents, extracts proposals |
| Mail ingestion | `npm run dev:mail` | Watches the mailbox and stores vendor replies (run exactly one) |

Use `npm start`, `npm run start:worker` and `npm run start:mail` to run them without auto-restart.

**Or run the whole backend in Docker** instead of steps 3 and 4: `docker compose --profile app up -d --build` (it runs the migrations, then starts the three processes). Create the first user with `docker compose --profile app run --rm api node scripts/createUser.js --email ... --name ... --role admin`.

### 5. Start the frontend

```bash
cd frfp
cp .env.example .env
pnpm install
pnpm dev
```

Open http://localhost:5173 and log in. The API runs at http://localhost:3000.

### Running the tests

```bash
cd Brfp
npm test                   # backend unit tests
npm run test:integration   # backend integration tests (needs docker compose up -d)

cd ../frfp
pnpm lint
pnpm typecheck
pnpm test
```

## Project structure

```
Brfp/                  Backend (Node.js, Express)
  src/routes/          API routes and the roles allowed on each
  src/services/        Workflow rules: RFPs, invitations, ingestion, review, evaluation, decisions
  src/workers/         Background jobs: drafting, sending, document reading, extraction
  src/evaluation/      The deterministic scoring engine
  src/ai/              The single gateway to Gemini and the versioned prompts
  migrations/          Database schema, one numbered migration per change
  eval/extraction/     Extraction accuracy evaluation with hand-checked answers
frfp/                  Frontend (React, TypeScript)
docs/                  Documentation
docker-compose.yml     PostgreSQL, Redis and the backend services
```

## Documentation

- [How it works](docs/HOW_IT_WORKS.md): each step from sending an RFP to the decision
- [API reference](docs/API.md): every route, its roles and its responses
- [Evaluation](docs/EVALUATION.md): the scoring formulas, with a worked example
- [AI pipeline](docs/AI_PIPELINE.md): prompts, structured output, safeguards and accuracy measurement
- [Database](docs/DATABASE.md): tables and migrations
- [Testing](docs/TESTING_STRATEGY.md): how the tests are organised
