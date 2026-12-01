import type { Paper, Provider, Request, SearchReceipt } from './model.ts';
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

function doiUrl(doi: string): string {
  return 'https://doi.org/' + doi.split('/').map(encodeURIComponent).join('/');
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

type Endpoint = {
  route: string;
  url: string;
  parse: (body: unknown) => Paper[];
  timeout?: number;
  retry?: boolean;
  requireAbstract?: boolean;
};

type Adapter = {
  provider: Provider;
  endpoint: (query: string) => Endpoint;
};

function collection(body: unknown, field: string): unknown[] {
  const items = record(body)[field];
  if (!Array.isArray(items)) throw new Error('Malformed response: missing ' + field + ' array');
  return items;
}

function parseOpenAlex(body: unknown): Paper[] {
  return collection(body, 'results').map((raw) => {
    const item = record(raw);
    const doi = doiValue(item.doi);
    return {
      title: plain(str(item.display_name)),
      authors: array(item.authorships).map((authorship) => str(record(record(authorship).author).display_name)).filter(Boolean),
      year: typeof item.publication_year === 'number' ? item.publication_year : undefined,
      doi,
      url: doi ? doiUrl(doi) : scholarlyUrl(str(record(item.primary_location).landing_page_url)) || scholarlyUrl(str(item.id)),
      abstract: plain(abstractFromIndex(item.abstract_inverted_index)),
      providers: ['OpenAlex'],
    };
  });
}

function parseArxivRecords(body: unknown): Paper[] {
  return collection(body, 'data').map((raw) => {
    const item = record(record(raw).attributes);
    const doi = doiValue(item.doi);
    const id = doi?.match(/^10\.48550\/arxiv\.((?:\d{4}\.\d{4,5}|[a-z.-]+\/\d{7})(?:v\d+)?)$/)?.[1];
    const description = array(item.descriptions).map(record).find((entry) => entry.descriptionType === 'Abstract');
    return {
      title: plain(str(record(array(item.titles)[0]).title)),
      authors: names(item.creators),
      year: typeof item.publicationYear === 'number' ? item.publicationYear : undefined,
      doi,
      url: id ? 'https://arxiv.org/abs/' + id : '',
      abstract: plain(str(description?.description)),
      providers: ['arXiv'],
    };
  });
}

const entities: Record<string, string> = { amp: '&', apos: "'", gt: '>', lt: '<', nbsp: ' ', quot: '"' };

function jatsText(value: unknown): string {
  const text = str(value).replace(/&(#x[0-9a-f]+|#\d+|amp|apos|gt|lt|nbsp|quot);/gi, (entity, name: string) => {
    const key = name.toLowerCase();
    if (!key.startsWith('#')) return entities[key];
    const hex = key.startsWith('#x');
    const point = Number.parseInt(key.slice(hex ? 2 : 1), hex ? 16 : 10);
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff)
      ? String.fromCodePoint(point) : entity;
  });
  return plain(text.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?(?:[a-z][\w.-]*:)?([a-z][\w.-]*)(?:\s(?:"[^"]*"|'[^']*'|[^<>"'])*)?\/?>/gi,
      (_tag, localName: string) => /^(?:abstract|p|title|sec|br|list-item)$/i.test(localName) ? ' ' : ''));
}

function parseCrossref(body: unknown): Paper[] {
  return collection(record(body).message, 'items').map((raw) => {
    const item = record(raw);
    const doi = doiValue(item.DOI);
    const date = array(array(record(item.published)['date-parts'])[0]);
    return {
      title: jatsText(array(item.title)[0]),
      authors: array(item.author).map((author) => {
        const { given, family, name } = record(author);
        return plain(`${str(given)} ${str(family)}`) || plain(str(name));
      }).filter(Boolean),
      year: typeof date[0] === 'number' ? date[0] : undefined,
      doi,
      url: doi ? doiUrl(doi) : '',
      abstract: jatsText(item.abstract),
      providers: ['Crossref'],
    };
  });
}

const semanticBase = 'https://api.semanticscholar.org/graph/v1/paper/';
const semanticFields = 'title,authors,year,url,abstract,externalIds';

function parseSemantic(raw: unknown): Paper {
  const item = record(raw);
  const doi = doiValue(record(item.externalIds).DOI);
  return {
    title: plain(str(item.title)),
    authors: names(item.authors),
    year: typeof item.year === 'number' ? item.year : undefined,
    doi,
    url: scholarlyUrl(str(item.url)) || (doi ? doiUrl(doi) : ''),
    abstract: plain(str(item.abstract)),
    providers: ['Semantic Scholar'],
  };
}

export function semanticIdentifier(doi: string): Endpoint {
  return {
    route: 'Semantic Scholar DOI ' + doi,
    url: semanticBase + 'DOI:' + doi.split('/').map(encodeURIComponent).join('/') + '?' + new URLSearchParams({ fields: semanticFields }),
    parse: (body) => {
      const paper = parseSemantic(body);
      return [{ ...paper, doi: paper.doi ?? doi, url: paper.url || doiUrl(doi) }];
    },
    retry: false,
    timeout: 2_500,
  };
}

export const adapters: Adapter[] = [
  {
    provider: 'OpenAlex',
    endpoint: (query) => ({
      route: 'OpenAlex search',
      url: 'https://api.openalex.org/works?' + new URLSearchParams({
        search: query, 'per-page': String(PAGE),
        select: 'id,doi,display_name,publication_year,authorships,abstract_inverted_index,primary_location',
      }),
      parse: parseOpenAlex,
    }),
  },
  {
    provider: 'arXiv',
    endpoint: (query) => ({
      route: 'arXiv records via DataCite',
      url: 'https://api.datacite.org/dois?' + new URLSearchParams({
        query: 'prefix:10.48550 AND titles.title:(' + query.split(' ').map((word) => '"' + word + '"').join(' OR ') + ')',
        'page[size]': String(PAGE), sort: 'relevance',
      }),
      parse: parseArxivRecords,
      timeout: 8_000,
    }),
  },
  {
    provider: 'Semantic Scholar',
    endpoint: (query) => ({
      route: 'Semantic Scholar search',
      url: semanticBase + 'search?' + new URLSearchParams({ query, limit: String(PAGE), fields: semanticFields }),
      parse: (body) => collection(body, 'data').map(parseSemantic),
      timeout: 3_000,
    }),
  },
  {
    provider: 'Crossref',
    endpoint: (query) => ({
      route: 'Crossref search',
      url: 'https://api.crossref.org/works?' + new URLSearchParams({
        'query.bibliographic': query, filter: 'has-abstract:true', rows: String(PAGE),
        select: 'DOI,title,author,published,abstract',
      }),
      parse: parseCrossref,
      requireAbstract: true,
    }),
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

export function describeReceipt(receipt: SearchReceipt): string {
  const status = receipt.status === 'blocked' ? 'Network/CORS (HTTP status unavailable)'
    : receipt.status === 'timeout' ? 'Timeout'
      : 'HTTP ' + receipt.status + (receipt.status === 429 ? ' (rate limited)' : '');
  return `${receipt.route}: ${status} · ${receipt.count} usable · ${receipt.elapsedMs} ms` +
    (receipt.discarded ? ` · ${receipt.discarded} malformed records discarded` : '') +
    (receipt.issue ? ` · ${receipt.issue}` : '') + (receipt.cached ? ' · from cache' : '');
}

export function createLookup(request: Request) {
  const cache = new Map<string, { papers: Paper[]; receipt: SearchReceipt; expires: number }>();
  return async (endpoint: Endpoint, signal: AbortSignal, report: (receipt: SearchReceipt, retry: boolean) => void) => {
    signal.throwIfAborted();
    const { url, route, parse } = endpoint;
    const hit = cache.get(url);
    if (hit && hit.expires > Date.now()) {
      report({ ...hit.receipt, cached: true, elapsedMs: 0 }, false);
      return hit.papers;
    }

    const attempts = endpoint.retry === false ? 1 : ATTEMPTS;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      const start = performance.now();
      const timeout = AbortSignal.timeout(endpoint.timeout ?? 6_000);
      const combined = AbortSignal.any([signal, timeout]);
      const receipt: SearchReceipt = { route, status: 'blocked', elapsedMs: 0, count: 0, discarded: 0 };
      let retryDelay: number | undefined;
      let papers: Paper[] = [];
      try {
        const response = await request(url, { signal: combined, credentials: 'omit' });
        receipt.status = response.status;
        if (response.ok) {
          const body: unknown = await response.json();
          const parsed = parse(body);
          papers = parsed.filter((item) => item.title && item.url && (!endpoint.requireAbstract || item.abstract));
          receipt.count = papers.length;
          receipt.discarded = parsed.length - papers.length;
        } else if (response.status === 429 || response.status >= 500) {
          retryDelay = retryMillis(response.headers.get('Retry-After'));
        }
      } catch {
        signal.throwIfAborted();
        if (timeout.aborted) {
          receipt.status = 'timeout';
          retryDelay = 750;
        } else if (receipt.status === 'blocked') {
          retryDelay = 750;
        } else {
          receipt.issue = 'Malformed provider payload';
        }
      }
      signal.throwIfAborted();
      receipt.elapsedMs = Math.round(performance.now() - start);
      const retry = attempt < attempts && retryDelay !== undefined && retryDelay <= 2_000;
      report(receipt, retry);
      if (retry) {
        await pause(retryDelay!, signal);
        continue;
      }
      if (isSuccessful(receipt) && !receipt.discarded) {
        if (cache.size >= 60) cache.delete(cache.keys().next().value!);
        cache.set(url, { papers, receipt, expires: Date.now() + CACHE_MS });
      }
      return papers;
    }
    return [];
  };
}

export function isSuccessful(receipt: SearchReceipt): boolean {
  return typeof receipt.status === 'number' && receipt.status >= 200 && receipt.status < 300 && !receipt.issue;
}
