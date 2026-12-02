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
    UI["Browser: question, cancel, live trail"] --> P["Planner: topic, evaluation, comparison"]
    subgraph worker["Dedicated Web Worker"]
        P --> OA["OpenAlex search"]
        P --> AR["arXiv records via DataCite"]
        P --> SS["Semantic Scholar keyword search"]
        P --> CR["Crossref search: records with abstracts"]
        OA & AR & CR --> DOI["If needed: select up to 3 DOI lookups"]
        SS -. no usable abstract .-> DOI
        OA & AR & SS & CR & DOI --> R["Screener: deduplicate, rank, preserve provenance"]
        R --> S["Synthesizer: cited excerpts, contrasts, open questions"]
        S --> C["Critic: quoted, related, unsupported"]
    end
    S -. optional summaries .-> M["User-selected HTTPS model endpoint"]
    M -. candidate findings .-> S
    worker -. structured activity and request receipts .-> UI
    C --> B["Citation ledger and Markdown export"]
```

| Agent | Responsibility |
| --- | --- |
| Planner | Keeps the original question and derives evaluation and comparison facets. The queries use normalized content terms. |
| Searchers | Start four keyword searches in parallel and run at most one follow-up per provider sequentially. Broaden an empty search; retain existing results if a follow-up fails. If Semantic Scholar has no abstracts from search, try up to three DOI lookups from ranked OpenAlex, arXiv, and Crossref candidates, preferring different registration prefixes. This is enrichment, not an independent keyword result. |
| Screener | Merges papers connected by DOI or normalized title, preferring abstracts with more topical evidence and keeping the original attribution when the best excerpt is equivalent. Ranks up to eight papers using title coverage (64%) and abstract coverage (36%) of the question’s content terms. It reserves space for each provider with relevant records, prioritizing usable abstract evidence, then fills in relevance order. The score is relevance, not confidence. |
| Synthesizer | Picks up to five relevant abstract sentences from distinct papers, giving each provider a slot when it supplied a distinct excerpt that matches two question terms (or the sole term in a one-term query). A provider can appear in the ledger without being quoted. A possible contrast requires opposed wording with some shared terms. Open questions are cited limitations when available or prompts for further research. |
| Critic | Checks citation IDs and searches cited abstracts for an exact sentence or a close lexical match. Number and negation mismatches are guardrails. A related excerpt is **not** proof of entailment. Unsupported claims stay visible and flagged. |

**Execution budget.** Searches request at most nine records per response. Responses are validated before screening. A request can retry once on rate limits, transient server errors, timeouts, or an opaque network failure. An exposed `Retry-After` longer than two seconds ends that route rather than retrying early. DOI checks are sequential, have shorter timeouts, and do not retry. Valid responses are cached in worker memory for five minutes. Cancel terminates the worker, its outstanding requests, and its cache; a new run starts fresh.

**Evidence trail.** The worker sends typed events as it progresses. The UI and Markdown distinguish full, partial, empty, and unavailable provider coverage, and record each attempt's HTTP status when visible, elapsed time, and usable/discarded counts. Coverage shows candidates before screening, how many papers from each provider made the ledger, how many ledger abstracts came from each provider, and how many distinct abstracts supported a **Quoted** finding. A successful search can still yield zero citations; duplicate metadata can count for more than one provider, but quoted evidence counts only for the provider that supplied the abstract. An opaque browser failure does not expose the underlying status. No papers, or papers without usable abstracts, produce an explicit evidence gap rather than a generated answer.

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

The regular browser smoke checks use deterministic provider fixtures and verify that the citation ledger can retain abstracts from OpenAlex, arXiv, and Crossref. The opt-in live check uses actual services and requires a quoted finding, an inspectable citation, and accurate counts for all four providers. It does not require any specific provider to make the shortlist. To check a deployment, set `PAPERTRAIL_URL` to its full base URL ending in `/`. Set `PAPERTRAIL_ARTIFACTS_DIR` to an existing directory to save the Markdown download, browser evidence report, and screenshot. CI runs the unit suite, build, and deterministic Chromium checks.

## Deploy to GitHub Pages

1. Run `npm ci` and `npm run build`. Vite sets the asset base to `/zyrelyx-global-ai-hackathon-2026/`.
2. Publish the contents of `dist/`, with an empty `.nojekyll`, at the root of the `gh-pages` branch.
3. In **Settings → Pages**, choose **Deploy from a branch**, select `gh-pages` and `/ (root)`, and save.
4. Verify from Chromium: `PAPERTRAIL_URL=https://zq051031.github.io/zyrelyx-global-ai-hackathon-2026/ PAPERTRAIL_LIVE=1 npm run test:browser`.

## Data, privacy, and limitations

- The selected scholarly services receive topic search terms. arXiv's Atom endpoint returned HTTP 200 without an `Access-Control-Allow-Origin` header for the Pages origin, so PaperTrail searches arXiv's [DataCite-registered DOIs](https://info.arxiv.org/help/doi.html) under prefix `10.48550` and links the results to arXiv. The app explicitly requests [relevance sorting](https://support.datacite.org/reference/get_dois) from DataCite; without it, the first page can be dominated by newer but weaker matches. This covers registered metadata, not necessarily every Atom result. No proxy is used.
- Crossref provides a separate no-key search for DOI records with deposited abstracts. PaperTrail requests only such records, converts JATS markup to plain text, and scores them through the same Screener as other sources. Not all publishers deposit abstracts with Crossref.
- Semantic Scholar's anonymous keyword endpoint returned HTTP 429 without CORS headers in direct probes. The browser can report only a network/CORS failure for such a response. Single-DOI requests can return readable HTTP 200 or 404 responses; lookup coverage is marked partial when records are recovered. No quota is purchased and no scholarly API key is required.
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
| [arXiv](https://info.arxiv.org/) via [DataCite REST API](https://support.datacite.org/reference/introduction) | DOI-registered arXiv titles, authors, and abstracts via DataCite metadata ([CC0](https://creativecommons.org/publicdomain/zero/1.0/)); linked papers retain their individual licenses. The [Atom API](https://info.arxiv.org/help/api/index.html) was diagnosed but is not called by the app. |
| [Semantic Scholar Graph API](https://www.semanticscholar.org/product/api) | Scholarly search and metadata; [API license terms](https://www.semanticscholar.org/product/api/license). |
| [Crossref REST API](https://www.crossref.org/documentation/retrieve-metadata/rest-api/) | DOI metadata and publisher-deposited abstracts. Crossref metadata is generally reusable; abstracts can have separate copyrights. |
| [Chat Completions protocol](https://platform.openai.com/docs/api-reference/chat) | Optional user-selected compatible service, subject to its own terms. No vendor SDK is bundled. |
| [GitHub Actions](https://github.com/features/actions) and [GitHub Pages](https://pages.github.com/) | CI and hosting; official [checkout](https://github.com/actions/checkout) and [setup-node](https://github.com/actions/setup-node) actions are MIT. |

Transitive build and test packages are pinned in `package-lock.json`. The site uses native browser APIs and system fonts; it ships no third-party runtime framework, remote font, or stock artwork. The MIT license covers PaperTrail code, not retrieved publications.

## Zyrelyx Global AI Hackathon

PaperTrail's core was written for the December 1–7, 2026 sprint. Its [rubric](https://zyrelyx-global-ai-hackathon.devpost.com/) alignment:

| Criterion | PaperTrail |
| --- | --- |
| Technical architecture & engineering depth (35%) | Inspect the typed worker, parallel fan-out, bounded identifier fallback, validated record joins, and tests for malformed responses, cancellation, and partial coverage. |
| Innovation & originality (25%) | The brief carries evidence receipts: the origin of each abstract, its citation ID, the exact or nearest passage, and what the Critic could not verify. |
| Real-world utility & scalability (25%) | No key or backend for ordinary research. Fixed retrieval bounds and cached responses limit client work and public API calls. Researchers can take the Markdown audit trail with them. |
| Execution & demo clarity (15%) | The live walkthrough goes from question to two independently sourced excerpts, a visible provider recovery, and an exported brief. |
