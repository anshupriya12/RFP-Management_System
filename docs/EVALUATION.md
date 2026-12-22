# Evaluation (P1.9)

How the system compares proposals and recommends one. **Code scores; the AI is not involved.** The engine is a set of pure functions in `Brfp/src/evaluation/`; `services/evaluationService.js` loads its input and stores the result. A run takes milliseconds, so it happens inside the request (`POST /rfps/:id/evaluations`), with no background job.

## What is evaluated
- Only proposals whose review is complete (`verified`, P1.8). Their values were checked by code against the vendor's quote and confirmed or corrected by a person.
- Other proposals are stored as **excluded**, with the reason ("Review not complete (status: needs review)"), so nobody is left out silently.
- The RFP must be `sent` or `closed`, and its criteria weights must add up to 100.

## Steps
1. **Requirements.** Each RFP requirement is compared with the vendor's value for it (`requirements.js`):
   - `>=`, `<=`, `=` on numbers; `includes` and `=` on text (case and extra spaces ignored); yes/no.
   - Units (`units.js`): MB/GB/TB (binary: 1 TB = 1024 GB) and day/week/month/year (1 year = 365.25 days, 1 month = 1/12 year). A converted value is compared with a 2.5% tolerance, so rounding in a conversion never decides a result ("1000 GB" meets "≥ 1 TB"). A value without a unit takes the target's unit, and that is flagged. A known unit followed by other words is that unit (`months on-site` → month, `GB DDR5` → GB; engine v2); any other unit text is compared only with the same words (`per month` is not `month`).
   - A leading number and the word after it are read from text: "16GB DDR5" → 16 GB. Anything unusual ("2 x 16 GB", "5 to 7 days") gives an odd unit, so the result is `cannot_compare`, never a guess.
   - Results: `met`, `not_met`, `not_stated`, `cannot_compare`, `no_target` (no measurable target).
2. **Mandatory gate.** A mandatory requirement `not_met` or `not_stated` → **disqualified**, with the reason, the vendor's quote and its page. A vendor who does not state something has not offered it. A mandatory requirement that code cannot compare does **not** disqualify (the limit is the code's, not the offer's); it is flagged "check by hand".
3. **Scores** (`formulas.js`), each 0–100, for the proposals not disqualified:

| Criterion (default weight) | Formula | Missing information |
|---|---|---|
| Technical (35) | measurable technical requirements met ÷ measurable ones × 100 (`no_target` left out; none at all → 100 for everyone) | `not_stated` and `cannot_compare` count as not met, and are flagged |
| Price (30) | lowest compliant price ÷ this price × 100. Prices are compared **including tax**: a price stated without tax but with a rate is raised by it | 0 and flagged. Unknown tax basis: compared as stated, flagged. Another currency: 0, flagged "compare by hand" (no automatic exchange rate) |
| Delivery (15) | ≤ required days → 100; then −(100 ÷ required) per extra day, floor 0. Without a required time: fastest ÷ this × 100 | 0 and flagged |
| Warranty (10) | ≥ required months → 100; otherwise this ÷ required × 100. Without a requirement: this ÷ longest × 100 | 0 and flagged |
| Payment terms (10) | min(net days ÷ preferred net days, 1) × 100, then × (1 − advance payment %) | Net days missing: 0 and flagged. Advance not stated: none assumed, flagged |

   - **Required delivery days / warranty months** come from the criterion's `params` (`required_days`, `required_months`), otherwise from the RFP's delivery (`<=`) and warranty (`>=`) requirements (the strictest), otherwise the score is relative. **Preferred net days:** `params.preferred_net_days`, default 60.
   - **Comparison currency:** the RFP's currency, otherwise the most common one among compliant proposals.
4. **Total and rank.** Total = Σ score × weight ÷ 100, ranked on unrounded totals; totals equal to 2 decimals share a rank. Stored values are rounded to 2 decimals; explanations show 1.
5. **Recommendation:** the first-ranked proposal, with its lead over the second. A tie, or a lead under 2 points (`CLOSE_GAP`), is marked: a person should decide. The system recommends; it never awards: a person decides (P1.10, `services/decisionService.js`). An award must cite the latest evaluation and that evaluation must not be out of date; awarding any proposal not ranked first is an override.

## Worked example (roadmap §5.5, a unit test and an integration test)
Laptop RFP: RAM ≥ 32 GB, SSD ≥ 1 TB and an i7 CPU mandatory; warranty ≥ 3 years; delivery ≤ 30 days; default weights.

| Vendor | Facts | Technical | Price | Delivery | Warranty | Payment | Total |
|---|---|---|---|---|---|---|---|
| Alpha | 62,500, 25 days, 36 months, net 30 | 100 | 60,000 ÷ 62,500 = 96.0 | 100 | 100 | 30 ÷ 60 = 50 | **93.8** |
| Bravo | 58,000, "16GB DDR5" | | | | | | **Disqualified**: RAM 16 GB; asked ≥ 32 GB |
| Charlie | 60,000, 40 days, 36 months, net 45 | 100 | 100 | 100 − 10 × 3.3 = 66.7 | 100 | 75 | **92.5** |

Alpha is recommended, 1.3 points ahead: a close result. Bravo is the cheapest but, being disqualified, does not set the lowest price.

## What is stored
- `evaluations`: one row per run, with `config` (the weights, parameters and requirements used, what the formulas compared against, and the recommendation), `engine_version`, `inputs_hash` and `created_by`. Runs are kept.
- `evaluation_results`: per proposal: `ranked` / `disqualified` / `excluded`, rank, total, reasons, the result for each requirement and the values used (with each extracted field's id).
- `evaluation_scores`: per criterion: weight, score, weighted points, explanation, flags.
- Each run is audited (`evaluation.run`).

**Out of date:** `inputs_hash` covers the engine version, weights, parameters, requirements, every value used and which proposals were left out. If today's inputs give another hash, the API returns `stale: true` and the page asks to run again. Earlier runs keep what they said.

**After a decision** the RFP is no longer evaluated and its reviewed values are locked. A vendor email that arrives later is still stored and extracted, but changes neither the decision nor the evaluation it cites.

## Report and "what if" (P2.6)
- **Printable report** (`/rfps/:id/evaluation/report`, the evaluation page's "Printable report" link): the latest stored evaluation with every calculation written out (nothing collapsed), the requirement results, the disqualified and the not-evaluated proposals with their reasons, and the decision and its reason if one was made. It warns when the evaluation is out of date. The browser's "Print → Save as PDF" makes the PDF; there is no server-side PDF renderer.
- **What if** (`POST /rfps/:id/evaluations/what-if`, buyers and evaluators; body `{ weights: { technical: 20, price: 60, … } }`): ranks the RFP's current reviewed values twice, with its own weights and with the ones sent, using the same engine, and returns both ranks and totals per proposal and both recommendations. The weights must name exactly the RFP's criteria, each from 0 to 100, adding up to 100 (400 otherwise). Nothing is stored or audited: it changes no evaluation, recommendation or decision, and it also works after a decision. Disqualification does not depend on weights, so a disqualified proposal stays disqualified.
- Both are calculated by code; the AI is not involved.

## Changing the engine
A changed formula is a new `ENGINE_VERSION`; the version is stored with each run. Add a table-driven case to `tests/unit/evaluationEngine.test.js` for every rule.
