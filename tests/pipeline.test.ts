import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { critique, extract, plan, screen } from '../src/agents.ts';
import { createPipeline } from '../src/pipeline.ts';
import { adapters, createLookup } from '../src/providers.ts';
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
const crossref = (items: object[] = []) => Response.json({ message: { items } });
const signal = () => new AbortController().signal;

describe('PaperTrail orchestration', () => {
  it('plans facets, starts all providers in parallel, merges duplicates and audits findings', async () => {
    const starts = new Set<string>();
    const pending: (() => void)[] = [];
    const request: typeof fetch = (input) => {
      const host = new URL(String(input)).hostname;
      starts.add(host);
      const reply = () => host === 'api.openalex.org' ? openAlex() : host === 'api.semanticscholar.org' ? semantic() : new Response('', { status: 403 });
      if (pending.length < 4) return new Promise((resolve) => pending.push(() => resolve(reply())));
      return Promise.resolve(reply());
    };
    const run = createPipeline(request);
    const events: Activity[] = [];
    const done = run({ question, signal: signal(), emit: (event) => events.push(event) });
    assert.equal(starts.size, 4);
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

    const crowded = screen([
      paper,
      { ...paper, providers: ['Crossref'], abstract: finding + ' Additional background describes the history of the field in detail.' },
      ...Array.from({ length: 8 }, (_, i) => ({
        ...paper, doi: undefined, title: title + ' study ' + i,
        abstract: finding.replace('12%', `${i + 1}%`),
      })),
      { ...paper, doi: undefined, title: 'Generation and accuracy', providers: ['arXiv'],
        abstract: 'The evaluation found that retrieval improved factual accuracy on a separate test collection.' },
      { ...paper, doi: undefined, title: 'Factual errors in historical archives', providers: ['Semantic Scholar'],
        abstract: '' },
      { ...paper, doi: undefined, title: 'Ocean circulation', providers: ['Semantic Scholar'],
        abstract: 'The currents were studied at several depths over the winter.' },
    ], question);
    assert.equal(crowded.length, 8);
    assert.deepEqual(crowded[0].providers, ['OpenAlex', 'Crossref']);
    assert.equal(crowded[0].abstractProvider, 'OpenAlex');
    assert.equal(crowded[0].abstract, finding);
    assert.equal(crowded.at(-1)?.title, 'Factual errors in historical archives');
    assert.deepEqual(crowded.map((item) => item.relevance), crowded.map((item) => item.relevance).sort((a, b) => b - a));
    const balanced = critique(extract(crowded, question).findings, crowded);
    assert.deepEqual(balanced.map((item) => item.verdict), Array(5).fill('Quoted'));
    assert.ok(balanced.some((item) => {
      const source = crowded[item.citationIds[0] - 1];
      return (source.abstractProvider ?? source.providers[0]) === 'arXiv';
    }));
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

  it('recovers Semantic Scholar via DOI after a rate limit, without inventing provider coverage', async () => {
    const dispatched: URL[] = [];
    const otherRegistrant = '10.3333/other';
    const duplicateRegistrant = '10.1234/nearby';
    const request: typeof fetch = async (input) => {
      const url = new URL(String(input));
      dispatched.push(url);
      if (url.hostname === 'api.openalex.org') {
        const item = (await openAlex().json()).results[0];
        return Response.json({ results: [
          item,
          { ...item, doi: duplicateRegistrant, display_name: 'Retrieval augmented generation and factual accuracy methods' },
          { doi: otherRegistrant, display_name: 'Retrieval augmented generation' },
        ] });
      }
      if (url.hostname === 'api.datacite.org') return Response.json({ data: [] });
      if (url.hostname === 'api.crossref.org') return crossref();
      if (url.pathname.endsWith('/search')) return new Response('', { status: 429, headers: { 'Retry-After': '60' } });
      return url.pathname.endsWith(doi)
        ? Response.json((await semantic().json()).data[0]) : new Response('', { status: 404 });
    };
    const brief = await createPipeline(request)({ question, signal: signal(), emit: () => {} });
    const arxiv = brief.providers.find((item) => item.provider === 'arXiv')!;
    const provider = brief.providers.find((item) => item.provider === 'Semantic Scholar')!;
    assert.equal(arxiv.status, 'empty');
    assert.equal(provider.status, 'partial');
    assert.deepEqual(provider.requests.map(({ status, count }) => [status, count]), [[429, 0], [200, 1], [404, 0], [404, 0]]);
    assert.deepEqual(provider.requests.slice(1).map(({ route }) => route), [doi, otherRegistrant, duplicateRegistrant]
      .map((id) => 'Semantic Scholar DOI ' + id));
    assert.equal(dispatched.filter((url) => url.pathname.endsWith('/search')).length, 1);
    assert.deepEqual(brief.citations[0].providers, ['OpenAlex', 'Semantic Scholar']);
  });

  it('distinguishes empty collections, malformed payloads and mixed-validity results', async () => {
    let openCalls = 0;
    const request: typeof fetch = async (input) => {
      const url = new URL(String(input));
      if (url.hostname === 'api.openalex.org') {
        if (++openCalls === 1) return Response.json({ results: 'not a collection' });
        return Response.json({ results: [(await openAlex().json()).results[0], { display_name: 'invalid link', id: 'javascript:alert(1)' }] });
      }
      if (url.hostname === 'api.crossref.org') return crossref();
      return Response.json({ data: [] });
    };
    const brief = await createPipeline(request)({ question, signal: signal(), emit: () => {} });
    const provider = brief.providers.find((item) => item.provider === 'OpenAlex')!;
    assert.equal(provider.status, 'partial');
    assert.equal(provider.retrieved, 1);
    assert.equal(provider.requests[0].issue, 'Malformed provider payload');
    assert.equal(provider.requests[1].discarded, 1);
    assert.equal(brief.citations.length, 1);
  });

  it('returns explicit coverage and no findings when all indexes are empty', async () => {
    const request: typeof fetch = async (input) => {
      const host = new URL(String(input)).hostname;
      return host === 'api.crossref.org' ? crossref() : Response.json(host === 'api.openalex.org' ? { results: [] } : { data: [] });
    };
    const brief = await createPipeline(request)({ question, signal: signal(), emit: () => {} });
    assert.deepEqual(brief.providers.map((item) => item.status), ['empty', 'empty', 'empty', 'empty']);
    assert.deepEqual(brief.citations, []);
    assert.deepEqual(brief.findings, []);
    assert.match(brief.disagreements[0], /coverage gap/);
  });

  it('uses arXiv DOI seeds and abstracts while OpenAlex is rate limited', async () => {
    const arxivDoi = '10.48550/arxiv.2501.00001';
    const request: typeof fetch = async (input) => {
      const url = new URL(String(input));
      if (url.hostname === 'api.openalex.org') {
        return new Response('', { status: 429, headers: { 'Retry-After': '60' } });
      }
      if (url.hostname === 'api.datacite.org') {
        assert.equal(url.searchParams.get('sort'), 'relevance');
        return Response.json({ data: [{ attributes: {
          doi: arxivDoi, titles: [{ title }],
          descriptions: [{ descriptionType: 'Abstract', description: finding }],
        } }] });
      }
      if (url.hostname === 'api.crossref.org') return crossref();
      if (url.pathname.endsWith('/search')) return Response.json({ data: [] });
      assert.equal(url.pathname, '/graph/v1/paper/DOI:' + arxivDoi);
      return Response.json({ title, externalIds: { DOI: arxivDoi } });
    };
    const brief = await createPipeline(request)({ question, signal: signal(), emit: () => {} });
    assert.deepEqual(brief.providers.map(({ status, retrieved }) => [status, retrieved]), [
      ['unavailable', 0], ['available', 2], ['partial', 1], ['empty', 0],
    ]);
    assert.equal(brief.providers[0].requests[0].status, 429);
    assert.deepEqual(brief.citations[0].providers, ['arXiv', 'Semantic Scholar']);
    assert.equal(brief.citations[0].abstractProvider, 'arXiv');
    assert.equal(brief.findings[0].verdict, 'Quoted');
  });

  it('normalizes Crossref JATS, merges DOI records, and attributes quoted evidence to the source of the abstract', async () => {
    const text = 'Retrieval augmented generation improved factual accuracy and reduced errors by 8% when using human-curated sources.';
    const request: typeof fetch = async (input) => {
      const url = new URL(String(input));
      if (url.hostname === 'api.openalex.org') return openAlex();
      if (url.hostname === 'api.semanticscholar.org') return semantic();
      if (url.hostname !== 'api.crossref.org') return new Response('', { status: 403 });
      assert.equal(url.searchParams.get('filter'), 'has-abstract:true');
      assert.equal(url.searchParams.get('rows'), '9');
      return crossref([{
        DOI: doi.toUpperCase(), title: [title],
        author: [{ given: 'Fixture', family: 'Author' }, { name: 'Research Group' }],
        published: { 'date-parts': [[2025, 3, 4]] },
        abstract: `<jats:p>Research &amp; Development dataset.</jats:p><jats:p>${text.replace('8%', '&#56;%')}</jats:p>`,
      }, { DOI: '10.1234/no-abstract', title: ['Empty markup'], abstract: '<jats:p/>' }]);
    };
    const brief = await createPipeline(request)({ question, signal: signal(), emit: () => {} });
    assert.equal(brief.citations.length, 1);
    assert.deepEqual(brief.citations[0].providers, ['OpenAlex', 'Semantic Scholar', 'Crossref']);
    assert.equal(brief.citations[0].abstract, 'Research & Development dataset. ' + text);
    assert.equal(brief.citations[0].abstractProvider, 'Crossref');
    assert.deepEqual(brief.citations[0].authors, ['Fixture Author', 'Research Group']);
    assert.equal(brief.citations[0].year, 2025);
    assert.equal(brief.findings[0].verdict, 'Quoted');
    assert.deepEqual(brief.findings[0].evidence, { citationId: 1, excerpt: text });
    assert.equal(brief.providers.find((provider) => provider.provider === 'Crossref')?.requests[0].discarded, 1);
  });

  it('reports a timed-out request without classifying a user abort as a failure', async () => {
    const blocked: typeof fetch = async (_input, options) => new Promise((_resolve, reject) => {
      const guard = setTimeout(() => reject(new Error('abort was not dispatched')), 250);
      const requestSignal = options!.signal!;
      requestSignal.addEventListener('abort', () => {
        clearTimeout(guard);
        reject(requestSignal.reason);
      }, { once: true });
    });
    const lookup = createLookup(blocked);
    const endpoint = { ...adapters[0].endpoint(question), retry: false, timeout: 1 };
    const statuses: (number | string)[] = [];
    assert.deepEqual(await lookup(endpoint, signal(), (receipt) => statuses.push(receipt.status)), []);
    assert.deepEqual(statuses, ['timeout']);

    const controller = new AbortController();
    const submitted = createPipeline(blocked)({ question, signal: controller.signal, emit: () => {} });
    controller.abort();
    await assert.rejects(submitted, { name: 'AbortError' });
  });
});
