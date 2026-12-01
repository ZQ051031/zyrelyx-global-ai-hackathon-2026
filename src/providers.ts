import type { Paper, Provider, Request } from './model.ts';
import { plain } from './text.ts';

const PAGE = 9;
const ATTEMPTS = 2;
const CACHE_MS = 5 * 60_000;

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function names(value: unknown): string[] {
  return array(value).map((person) => str(record(person).name)).filter(Boolean);
}

export function scholarlyUrl(value: string): string {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}

function doiValue(raw: unknown): string | undefined {
  const value = str(raw).trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').toLowerCase();
  return /^10\.\d{4,9}\/\S+$/.test(value) ? value : undefined;
}

function abstractFromIndex(raw: unknown): string {
  const words: string[] = [];
  for (const [word, positions] of Object.entries(record(raw))) {
    for (const index of array(positions)) {
      if (typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < 6000) words[index] = word;
    }
  }
  return words.filter(Boolean).join(' ');
}

type Adapter = {
  provider: Provider;
  endpoint: (query: string) => string;
  parse: (response: Response, parseAtom: AtomParser) => Promise<Paper[]>;
};

const arxivNs = 'http://www.w3.org/2005/Atom';
export type AtomParser = (xml: string) => Paper[] | Promise<Paper[]>;

export const parseAtom: AtomParser = (xml) => {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'feed') {
    throw new Error('Unexpected Atom response');
  }
  const read = (node: Element, tag: string) => plain(node.getElementsByTagNameNS(arxivNs, tag)[0]?.textContent ?? '');
  return Array.from(doc.getElementsByTagNameNS(arxivNs, 'entry')).map((item) => ({
    title: read(item, 'title'),
    authors: Array.from(item.getElementsByTagNameNS(arxivNs, 'author')).map((author) => read(author, 'name')).filter(Boolean),
    year: Number(read(item, 'published').slice(0, 4)) || undefined,
    doi: doiValue(item.getElementsByTagNameNS('http://arxiv.org/schemas/atom', 'doi')[0]?.textContent),
    url: scholarlyUrl(read(item, 'id').replace(/^http:/, 'https:')),
    abstract: read(item, 'summary'),
    providers: ['arXiv'],
  }));
};

export const adapters: Adapter[] = [
  {
    provider: 'OpenAlex',
    endpoint: (query) => 'https://api.openalex.org/works?' + new URLSearchParams({
      search: query, 'per-page': String(PAGE),
      select: 'id,doi,display_name,publication_year,authorships,abstract_inverted_index,primary_location',
    }),
    async parse(response) {
      return array(record(await response.json()).results).map((raw) => {
        const item = record(raw);
        const doi = doiValue(item.doi);
        return {
          title: plain(str(item.display_name)),
          authors: array(item.authorships).map((authorship) => str(record(record(authorship).author).display_name)).filter(Boolean),
          year: typeof item.publication_year === 'number' ? item.publication_year : undefined,
          doi,
          url: doi ? 'https://doi.org/' + doi : scholarlyUrl(str(record(item.primary_location).landing_page_url)) || scholarlyUrl(str(item.id)),
          abstract: plain(abstractFromIndex(item.abstract_inverted_index)),
          providers: ['OpenAlex'],
        };
      });
    },
  },
  {
    provider: 'arXiv',
    endpoint: (query) => 'https://export.arxiv.org/api/query?' + new URLSearchParams({
      search_query: 'all:"' + query.replace(/["\\]/g, ' ') + '"',
      max_results: String(PAGE), sortBy: 'relevance',
    }),
    async parse(response, readAtom) {
      return readAtom(await response.text());
    },
  },
  {
    provider: 'Semantic Scholar',
    endpoint: (query) => 'https://api.semanticscholar.org/graph/v1/paper/search?' + new URLSearchParams({
      query, limit: String(PAGE), fields: 'title,authors,year,url,abstract,externalIds',
    }),
    async parse(response) {
      return array(record(await response.json()).data).map((raw) => {
        const item = record(raw);
        return {
          title: plain(str(item.title)),
          authors: names(item.authors),
          year: typeof item.year === 'number' ? item.year : undefined,
          doi: doiValue(record(item.externalIds).DOI),
          url: scholarlyUrl(str(item.url)),
          abstract: plain(str(item.abstract)),
          providers: ['Semantic Scholar'],
        };
      });
    },
  },
];

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });
}

function retryMillis(header: string | null): number {
  if (!header) return 750;
  const ms = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(ms) ? Math.max(0, ms) : 750;
}

export function createLookup(request: Request, readAtom: AtomParser = parseAtom) {
  const cache = new Map<string, { papers: Paper[]; expires: number }>();
  return async (adapter: Adapter, query: string, signal: AbortSignal, warn: (message: string) => void) => {
    signal.throwIfAborted();
    const url = adapter.endpoint(query);
    const hit = cache.get(url);
    if (hit && hit.expires > Date.now()) return { papers: hit.papers, cached: true };

    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      let response: Response;
      try {
        response = await request(url, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(6_000)]),
          credentials: 'omit',
        });
      } catch (error) {
        signal.throwIfAborted();
        const detail = error instanceof Error && error.name === 'TimeoutError'
          ? 'request timed out' : 'request blocked by CORS or unavailable from this browser';
        if (attempt === ATTEMPTS) throw new Error(detail);
        warn(detail + '; retrying once');
        await pause(750, signal);
        continue;
      }
      if (response.ok) {
        const papers = (await adapter.parse(response, readAtom)).filter((item) => item.title && item.url);
        if (cache.size >= 60) cache.delete(cache.keys().next().value!);
        cache.set(url, { papers, expires: Date.now() + CACHE_MS });
        return { papers, cached: false };
      }
      const detail = response.status === 429 ? 'HTTP 429 (rate limited)' : 'HTTP ' + response.status;
      const delay = retryMillis(response.headers.get('Retry-After'));
      if (attempt === ATTEMPTS || (response.status !== 429 && response.status < 500) || delay > 2_000) {
        throw new Error(detail);
      }
      warn(detail + '; retrying once');
      await pause(delay, signal);
    }
    throw new Error('Search did not complete');
  };
}
