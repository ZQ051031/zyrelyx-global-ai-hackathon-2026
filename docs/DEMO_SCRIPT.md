# PaperTrail demo · 2½ minutes

**Question:** How does retrieval augmented generation affect factual accuracy?

**Setup:** Open [PaperTrail](https://zq051031.github.io/zyrelyx-global-ai-hackathon-2026/) and leave optional model settings blank. The examples below were observed in Chromium on December 1, 2026, with live scholarly requests and no API key.

| Time | Show | Talk track |
| --- | --- | --- |
| 0:00–0:20 | Click **Retrieval & factuality**, then **Run briefing**. | “A literature search gives you papers. PaperTrail gives you a brief you can audit. I’m running it without a key.” |
| 0:20–0:55 | Point to the Planner facets and **Live trail**. | “A dedicated browser worker starts three searches in parallel. In my run OpenAlex and arXiv’s DataCite records returned 18 candidates each. Semantic Scholar’s keyword request was blocked, but one of three DOI lookups succeeded. The trace shows the actual HTTP statuses the browser could read, timing, and counts.” |
| 0:55–1:35 | Compare findings **[1]** and **[2]**. Follow both citation links; open **Inspect abstract** on one. | “The Screener merged duplicate records and ranked eight papers. These excerpts came from separate catalogs, and the ledger shows who supplied each abstract. The Critic calls a verbatim sentence **Quoted**. A lexical match would be **Related**; a claim without adequate cited evidence would be **Unsupported**. This run has five quotes and no model paraphrases.” |
| 1:35–2:05 | Show **Disagreements**, **Open questions**, and provider coverage. | “The first paper’s accuracy is specific to its benchmark. We didn’t establish a direct disagreement, so the brief says that rather than claiming consensus. This is for deciding what to read next, not for replacing a systematic review.” |
| 2:05–2:30 | Click **Download Markdown** and open the file. | “The source links, rankings, audit labels, and provider receipts stay with the brief. The site needs no server for research, caps public requests, and caches valid responses for repeat queries.” |

## Example from the live run

> “The accuracy is significantly improved with our proposed multi-step retrieval pipeline, achieving an accuracy of 0.66 (>50% improvement).”

**Critic:** Quoted — Exact sentence from a cited abstract; not independently validated.

**[1], relevance 62/100:** [Fact, Fetch, and Reason: A Unified Evaluation of Retrieval-Augmented Generation](https://doi.org/10.18653/v1/2025.naacl-long.243), via OpenAlex. The figure pertains to that study's evaluation.

**[2], relevance 56/100:** [Automatic Occupational Coding through Retrieval-Augmented Generation](https://arxiv.org/abs/2611.31051), via arXiv’s DataCite records. Its excerpt describes classification without expert-labelled databases rather than a general factual-accuracy gain.

**Independent metadata check:** [A Survey on Retrieval-Augmented Text Generation for Large Language Models](https://doi.org/10.1145/3805774) appeared in both OpenAlex and Semantic Scholar; the chosen abstract came from OpenAlex. Provider availability and ranking can change. If the order shifts, show the displayed finding and open its actual citation rather than reading out the numbers above.
