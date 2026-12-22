# How it works

What happens to an RFP from the moment it is sent, step by step. Scoring formulas and a worked example are in [EVALUATION.md](EVALUATION.md); the AI calls in [AI_PIPELINE.md](AI_PIPELINE.md).

## The three processes

The backend is one codebase with three processes: the API, the worker and mail ingestion. Without the worker, RFPs are not drafted, emails to vendors stay "Queued" and documents are not read; without mail ingestion, replies are never collected. Run any number of API and worker processes, but exactly one mail ingestion. Each process shuts down cleanly on Ctrl+C or SIGTERM: it stops taking new work, finishes what is running (requests, the current job, emails being saved), then closes its connections. The processes refuse to start while a database migration is pending.

Without `SESSION_SECRET` in development, a random one is used and everyone is logged out when the API restarts; in production it is required. TLS certificates are always verified: if your network inspects TLS, set `NODE_EXTRA_CA_CERTS` in the shell instead of disabling checks.

## How mail ingestion reads the mailbox

It opens `INBOX` read-only and remembers the last message it processed (an IMAP UID, stored in the `mail_ingest_state` table), so it never changes read/unread flags and never misses mail: replies that arrive while it is stopped, or that someone has already opened, are picked up the next time it runs. On its first run it looks at mail from the day before the oldest RFP. Each email is stored at most once (by its Message-ID).

## How a reply becomes a proposal

Each email is matched to the invitation it answers: first by its reply headers (the Message-ID of the RFP email), then by the `+rfp-<token>` address it was sent to (so it also works when a mail client drops the headers, or the vendor writes a new email), and for older RFPs by the lists they were sent with. The sender must be the invited vendor's address or a colleague at the same company domain (on public domains such as gmail.com only the exact address counts). A matched reply is filed under one **proposal** per RFP and vendor: its text and every attachment become **documents**, and the original `.eml` is kept. Attachments are checked by their content, not their name: PDF, DOCX, XLSX, CSV, PNG and JPEG up to 20 MB are stored; others (programs, old `.doc`/`.xls`, files with macros, archives, a file whose name lies about its type, too large, empty, more than 20 per email) are listed as rejected with the reason, and their bytes are not kept. A reply from anyone else is kept as `sender_mismatch` and not scored; an email that is clearly about an RFP (sent to a `+rfp-` address, or with a reference like `RFP-2026-0012` in the subject) but matches no invitation is kept as `unmatched`. All other mail in the mailbox is ignored and not stored. Files are stored under their SHA-256 in `STORAGE_DIR`.

## How the text of a document is read

Every stored document (the email text and each accepted file) is queued for text extraction, which the worker process runs: PDF page by page (pdf.js), Word split at its headings (mammoth, tables kept as rows), Excel and CSV in blocks of 200 rows with their cell range (read-excel-file, csv-parse). Each piece is stored with a locator such as `page 4` or `Prices!A1:C200`, so later steps can cite where a value came from. A page with almost no text is flagged as probably scanned (`low_text`); OCR for those comes later. Files come from outside, so each one is parsed in a separate process with a memory limit and a 60-second timeout, and Office files that would unpack to more than 200 MB are refused before parsing. The proposals panel shows, for each file, whether its text was read.

## How a proposal's facts are extracted

Once every document of a proposal has been read, the worker sends all its pages to Gemini in one call and asks for the commercial facts (currency, total price, tax, line items, delivery, warranty, support, payment terms, validity) and the vendor's value for each RFP requirement. Every value must come with its evidence: the page label and the vendor's exact words. Code then checks each one against the stored text: `verified` (the quote is on that page and the numbers match it), `quote_not_found` (the quote is not there: possibly invented), `inconsistent` (a number not in its quote, or quantity × price or the line totals not adding up) or `missing` (not stated, never assumed). The AI never scores or judges; it only reads. A proposal whose text has not changed is never sent again. The proposals panel shows how many values were verified, need checking or were not stated.

## How a person reviews the values

"Review values" on a proposal opens a page with every extracted value next to the vendor's words; "Open page" shows the stored page text with those words highlighted (the original file stays downloadable). A buyer or evaluator confirms a value or corrects it (typed per field: a whole number of days, a 3-letter currency, a line item…), with an optional note. A correction keeps what the AI read, and every change is written to the audit log. Once no value is left that code could not confirm (quote not found, numbers that do not match), they mark the review complete and the proposal becomes `verified`. A later change reopens it. When a new document leads to a new extraction, a review is kept only where the AI found exactly the same value with the same quote; anything that changed is reviewed again.

## How proposals are compared

"Evaluate proposals" on a sent RFP opens the evaluation. Code, not the AI, scores the reviewed proposals: a mandatory requirement not met or not stated disqualifies; the others get 0–100 for technical compliance, price, delivery, warranty and payment terms by fixed formulas, a weighted total and a rank. Every score opens to show its calculation ("60,000 ÷ 62,500 × 100 = 96.0") and anything flagged for a person (a missing value, another currency, a requirement code could not compare). The top proposal is *recommended*; a tie or a lead under 2 points is marked as close. Each run is stored with a snapshot of what it used, and the page says when something has changed since. Formulas and a worked example: [EVALUATION.md](EVALUATION.md).

## Reports and "what if"

"Printable report" on the evaluation page shows the latest evaluation with every calculation written out, the requirement results, the disqualified proposals and the decision with its reason; the browser's "Print → Save as PDF" makes the PDF. "What if the weights were different?" ranks the same reviewed values with other weights next to the RFP's own, so a buyer can see whether the recommendation depends on a weight. It is calculated by the same code and saved nowhere: it changes neither the recommendation nor the decision.

## How an RFP is decided

On the evaluation page a buyer awards the recommended proposal, awards another ranked one (an *override*, with a reason of at least 20 characters), rejects all proposals, or closes the RFP to ask for new ones (*rebid*; both need a reason). Awards need an up-to-date evaluation, and a reason too when the top proposals tie or a mandatory requirement has to be checked by hand. A decision is final: the RFP becomes `awarded` or `cancelled`, and its reviewed values, extractions and evaluations are locked. Vendors are not told automatically. "Show history" on the RFP page lists who did what, when and why.
