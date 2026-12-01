# PaperTrail demo · 2½ minutes

**Question:** How does retrieval augmented generation affect factual accuracy?

**Setup:** Open [PaperTrail](https://zq051031.github.io/zyrelyx-global-ai-hackathon-2026/) and leave optional model settings blank. If presenting from a local build, open the Vite URL instead. The results below were observed in Chromium against the built app on December 1, 2026, with live provider requests and no API key.

| Time | Show | Talk track |
| --- | --- | --- |
| 0:00–0:25 | Click **Retrieval & factuality**, then **Run briefing**. | “A literature search can give you a list of papers. PaperTrail gives you a brief you can audit. I'm asking about retrieval and factual accuracy, and I'm not giving it a model key.” |
| 0:25–0:55 | Point to **Live trail** and scroll through the search events if needed. | “The Planner makes an evaluation and a comparison query. Searchers fan out independently to OpenAlex, arXiv, and Semantic Scholar. The live trace shows what each tried and what was unavailable.” In the recorded run, OpenAlex supplied 18 candidate records; arXiv and Semantic Scholar were unavailable. |
| 0:55–1:40 | In **Key findings**, point to the **Quoted** badge and click **[1]** to jump to the citation ledger. Open **Inspect abstract**. | “The Screener ranks and deduplicates records. The Synthesizer extracts a sentence. The Critic marks it Quoted because it is present verbatim in the cited abstract. That is a check of attribution, not a promise that this result generalizes.” |
| 1:40–2:10 | Show **Disagreements** and **Open questions**. | “A possible contrast is a lead to investigate, not a confirmed disagreement. If the retrieved abstracts don't establish one, PaperTrail says so. The open questions point to checks that the retrieved abstracts cannot settle.” |
| 2:10–2:30 | Click **Download Markdown**. | “The brief travels with its coverage, evidence checks, and citations. Use it to decide what to read next, not as a substitute for reading the papers.” |

## Example from the live run

> “The accuracy is significantly improved with our proposed multi-step retrieval pipeline, achieving an accuracy of 0.66 (>50% improvement).”

**Critic:** Quoted — Exact sentence from a cited abstract; not independently validated.

**Source:** [Fact, Fetch, and Reason: A Unified Evaluation of Retrieval-Augmented Generation](https://doi.org/10.18653/v1/2025.naacl-long.243). The quoted number pertains to the paper's evaluation, not all retrieval-augmented systems. Provider availability and results can differ between runs. If [1] changes, show the first displayed finding and follow its own citation rather than repeating the earlier number.
