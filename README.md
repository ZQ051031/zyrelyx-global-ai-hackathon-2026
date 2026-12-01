# PaperTrail

**A research briefing you can audit.** Enter a research question, watch five agents work, and open every cited source from the resulting brief. PaperTrail runs in the browser without an account, API key, or application server.

[Open PaperTrail](https://zq051031.github.io/zyrelyx-global-ai-hackathon-2026/) · [2–3 minute demo](docs/DEMO_SCRIPT.md)

## What it does

- Searches public scholarly indexes in parallel and reports which providers responded.
- Ranks and deduplicates papers, extracts cited findings, and identifies possible contrasts and open questions.
- Labels findings **Quoted**, **Related**, or **Unsupported**. Click a citation number to open the ledger, inspect the abstract, and follow a DOI or publisher link.
- Exports a Markdown brief with the question, coverage, audit labels, and citations. Append a URL-encoded `?q=...` to prefill a question without running it.

## Architecture

```mermaid
flowchart TD
    UI["Browser UI"] --> P["Planner"]
    P --> OA["Searcher: OpenAlex"]
    P --> AR["Searcher: arXiv"]
    P --> SS["Searcher: Semantic Scholar"]
    OA --> R["Screener"]
    AR --> R
    SS --> R
    R --> S["Synthesizer: extractive by default"]
    S -. optional .-> M["User-selected OpenAI-compatible endpoint"]
    M -. candidate findings .-> S
    S --> C["Critic"]
    C --> B["Briefing and citation ledger"]
    P & OA & AR & SS & R & S & C -. activity events .-> UI
    B --> UI
```

| Agent | Responsibility |
| --- | --- |
| Planner | Keeps the original question and derives evaluation and comparison facets. The queries use normalized content terms. |
| Searchers | Three independent provider jobs run concurrently. Each issues at most two queries sequentially, requests nine records per query, and uses a bounded retry and timeout. Each successful query is cached in worker memory for five minutes. |
| Screener | Merges connected DOI and normalized-title matches, keeps the richest available abstract, records provider provenance, and ranks up to eight papers by weighted title and abstract term overlap. |
| Synthesizer | Picks relevant abstract sentences from distinct papers. It reports a possible contrast only when abstracts show opposed wording with some shared terms. The open questions are cited limitations when available or prompts for further research. |
| Critic | Checks citation IDs and searches cited abstracts for an exact sentence or a close lexical match. Number and negation mismatches are guardrails. A related excerpt is **not** proof of entailment. Unsupported claims stay visible and flagged. |

The typed pipeline runs in a dedicated Web Worker, and the page renders its activity events as they arrive. The browser's DOM parser handles Atom XML if arXiv supplies it. Cancel terminates the worker and its outstanding requests. A provider's failure does not discard other providers' results.

## Run locally

Use Node.js 22.13 or later.

```sh
npm ci
npm run dev
```

Open the URL Vite prints. Try **Retrieval & factuality**, then select **Run briefing**.

```sh
npm test
npm run build
npx playwright install chromium
npm run test:browser
PAPERTRAIL_LIVE=1 npm run test:browser
```

The regular browser smoke check uses deterministic provider fixtures; the opt-in check uses the actual services. To run the same check against a deployment, set `PAPERTRAIL_URL` to its full base URL ending in `/`. CI runs the unit suite, build, and deterministic Chromium check.

## Deploy to GitHub Pages

1. Run `npm ci` and `npm run build`. Vite sets the asset base to `/zyrelyx-global-ai-hackathon-2026/`.
2. Publish the contents of `dist/`, with an empty `.nojekyll`, at the root of the `gh-pages` branch.
3. In **Settings → Pages**, choose **Deploy from a branch**, select `gh-pages` and `/ (root)`, and save.
4. Verify from Chromium: `PAPERTRAIL_URL=https://zq051031.github.io/zyrelyx-global-ai-hackathon-2026/ PAPERTRAIL_LIVE=1 npm run test:browser`.

## Data, privacy, and limitations

- The selected scholarly services receive topic search terms. arXiv's public Atom endpoint can respond without CORS headers, and unauthenticated Semantic Scholar can respond with HTTP 429. Browsers cannot read non-CORS responses. PaperTrail logs failures and can complete using responding providers; it never fabricates a source. Coverage depends on public limits and availability.
- With no model settings the app quotes retrieved abstracts, rather than generating factual claims from model memory. If you enable the model hook, the supplied key, question, and abstract excerpts go directly to the CORS-enabled HTTPS endpoint you choose. Settings are kept in page memory only. An unusable response falls back to the extractive findings.
- The brief is based on retrieved abstracts, not full-paper appraisal or a systematic review. The Critic checks attribution and lexical evidence, not experimental validity. Absence of a detected disagreement does not show consensus.

## Third-party components

| Component | Use and terms |
| --- | --- |
| [Vite](https://github.com/vitejs/vite) | Development server and build tooling; MIT. |
| [TypeScript](https://github.com/microsoft/TypeScript) | Typed agent and UI code; Apache-2.0. |
| [Node.js](https://nodejs.org/) and [Node type declarations](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/node) | Build runtime, native test runner, and types; MIT (Node distributions also ship separately licensed components). |
| [Playwright and Chromium](https://playwright.dev/) | Browser checks; Playwright Apache-2.0, [Chromium licenses](https://chromium.googlesource.com/chromium/src/+/main/LICENSE). |
| [OpenAlex API](https://docs.openalex.org/) | Scholarly metadata and indexed abstracts; [OpenAlex data is CC0](https://openalex.org/). Source works can have separate rights. |
| [arXiv API](https://info.arxiv.org/help/api/index.html) | Atom search and metadata; [API terms](https://info.arxiv.org/help/api/tou.html), paper rights vary by submission. |
| [Semantic Scholar Graph API](https://www.semanticscholar.org/product/api) | Scholarly search and metadata; [API license terms](https://www.semanticscholar.org/product/api/license). |
| [Chat Completions protocol](https://platform.openai.com/docs/api-reference/chat) | Optional user-selected compatible service, subject to its own terms. No vendor SDK is bundled. |
| [GitHub Actions](https://github.com/features/actions) and [GitHub Pages](https://pages.github.com/) | CI and hosting; official [checkout](https://github.com/actions/checkout) and [setup-node](https://github.com/actions/setup-node) actions are MIT. |

Transitive build and test packages are pinned in `package-lock.json`. The site uses native browser APIs and system fonts; it ships no third-party runtime framework, remote font, or stock artwork. The MIT license covers PaperTrail code, not retrieved publications.

## Zyrelyx Global AI Hackathon

PaperTrail's core was written for the December 1–7, 2026 sprint. Its [rubric](https://zyrelyx-global-ai-hackathon.devpost.com/) alignment:

| Criterion | PaperTrail |
| --- | --- |
| Technical architecture & engineering depth (35%) | Typed workers and event messages, bounded parallel fetches, caches, aborts, and deterministic orchestration tests. |
| Innovation & originality (25%) | A briefing carries a citation ledger, evidence excerpts, audit labels, and visible gaps in provider coverage. |
| Real-world utility & scalability (25%) | No key or backend required; client-side execution, fixed retrieval bounds, and portable Markdown. |
| Execution & demo clarity (15%) | A working browser flow with visible agent activity, source inspection, and an export in a single run. |
