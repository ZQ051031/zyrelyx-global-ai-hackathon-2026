import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { critique, plan, screen } from '../src/agents.ts';
import { createPipeline } from '../src/pipeline.ts';
import type { Activity, Paper } from '../src/model.ts';

const question = 'How does retrieval augmented generation affect factual accuracy?';
const finding = 'Our evaluation found that retrieval augmented generation improves factual accuracy on the test collection by 12%.';
const title = 'Factual accuracy of retrieval augmented generation';
const doi = '10.1234/fixture';
const paper: Paper = { title, doi, url: 'https://doi.org/' + doi, abstract: finding, authors: ['Fixture Author'], providers: ['OpenAlex'] };
const openAlex = () => Response.json({ results: [{
  display_name: title, doi: 'https://doi.org/' + doi, publication_year: 2025,
  abstract_inverted_index: Object.fromEntries(finding.split(' ').map((part, i) => [part, [i]])),
}] });
const semantic = () => Response.json({ data: [{
  title, url: 'https://www.semanticscholar.org/paper/fixture', abstract: finding, externalIds: { DOI: doi },
}] });
const signal = () => new AbortController().signal;

describe('PaperTrail orchestration', () => {
  it('plans facets, starts all providers in parallel, merges duplicates and audits findings', async () => {
    const starts = new Set<string>();
    const pending: (() => void)[] = [];
    const request: typeof fetch = (input) => {
      const host = new URL(String(input)).hostname;
      starts.add(host);
      const reply = () => host === 'api.openalex.org' ? openAlex() : host === 'api.semanticscholar.org' ? semantic() : new Response('', { status: 403 });
      if (pending.length < 3) return new Promise((resolve) => pending.push(() => resolve(reply())));
      return Promise.resolve(reply());
    };
    const run = createPipeline(request);
    const events: Activity[] = [];
    const done = run({ question, signal: signal(), emit: (event) => events.push(event) });
    assert.equal(starts.size, 3);
    for (const release of pending) release();
    const brief = await done;

    assert.deepEqual(brief.facets, plan(question));
    assert.equal(new Set(brief.facets.map((facet) => facet.query)).size, 3);
    assert.equal(brief.citations.length, 1);
    assert.deepEqual(brief.citations[0].providers, ['OpenAlex', 'Semantic Scholar']);
    const { text, citationIds, verdict } = brief.findings[0];
    assert.deepEqual({ text, citationIds, verdict }, { text: finding, citationIds: [1], verdict: 'Quoted' });
    assert.equal(brief.mode, 'extractive');
    assert.match(brief.disagreements[0], /No direct disagreement/);
    assert.equal(brief.openQuestions.length, 2);
    assert.equal(brief.providers.find((item) => item.provider === 'arXiv')?.status, 'unavailable');
    assert.deepEqual([...new Set(events.map((event) => event.agent))], ['Planner', 'Searcher', 'Screener', 'Synthesizer', 'Critic']);
    await run({ question, signal: signal(), emit: (event) => events.push(event) });
    assert(events.some((event) => event.message.includes('from cache')));
  });

  it('ranks topic matches above weaker ones and flags invalid or unsupported claims', () => {
    const citations = screen([
      { ...paper, doi: undefined, title: 'Factual errors in historical archives', abstract: '' },
      paper,
    ], question);
    assert.deepEqual(citations.map(({ title }) => title), [title, 'Factual errors in historical archives']);
    assert.deepEqual(critique([
      { text: finding, citationIds: [1] },
      { text: finding, citationIds: [99] },
      { text: finding.replace('12%', '93%'), citationIds: [1] },
      { text: finding.replace('improves', 'does not improve'), citationIds: [1] },
      { text: finding.replace('Our evaluation found', 'The study reported'), citationIds: [1] },
    ], citations).map(({ verdict }) => verdict), ['Quoted', 'Unsupported', 'Unsupported', 'Unsupported', 'Related']);
  });

  it('audits model claims and falls back if the endpoint fails', async () => {
    const settings = { baseUrl: 'https://example.com/v1/', key: 'test-key', model: 'test-model' };
    let fail = false;
    const request: typeof fetch = async (input, options) => {
      const url = new URL(String(input));
      if (url.hostname === 'api.openalex.org') return openAlex();
      if (url.hostname !== 'example.com') return new Response('', { status: 403 });
      assert.equal(url.pathname, '/v1/chat/completions');
      assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer test-key');
      if (fail) return new Response('', { status: 400 });
      return Response.json({ choices: [{ message: { content: JSON.stringify({ findings: [
        { text: 'The moon is made of green cheese.', citationIds: [1] },
        { text: finding, citationIds: [1] },
      ] }) } }] });
    };
    const run = createPipeline(request);
    const options = { question, signal: signal(), emit: () => {}, model: settings };
    const generated = await run(options);
    assert.equal(generated.mode, 'model');
    assert.deepEqual(generated.findings.map(({ verdict }) => verdict), ['Unsupported', 'Quoted']);
    fail = true;
    const fallback = await run(options);
    assert.equal(fallback.mode, 'extractive');
    assert.equal(fallback.findings[0].text, finding);
  });

  it('stops when canceled before network dispatch', async () => {
    const controller = new AbortController();
    controller.abort();
    let requests = 0;
    const request: typeof fetch = async () => { requests++; return new Response(); };
    await assert.rejects(createPipeline(request)({ question, signal: controller.signal, emit: () => {} }), { name: 'AbortError' });
    assert.equal(requests, 0);
  });
});
