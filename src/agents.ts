import type { Citation, Claim, DraftClaim, Facet, Paper, Provider } from './model.ts';
import { overlap, plain, sentences, terms } from './text.ts';

const lenses = [
  { question: (topic: string) => `What do studies measure when investigating ${topic}?`, hint: 'evaluation' },
  { question: (topic: string) => `Where do results or methods for ${topic} diverge?`, hint: 'comparison' },
];

export function plan(question: string): Facet[] {
  const query = [...terms(question)].slice(0, 10).join(' ');
  const topic = question.replace(/[?.!]+$/, '').trim();
  return [
    { question, query },
    ...lenses.map((lens) => ({
      question: lens.question('“' + topic + '”'),
      query: `${query} ${lens.hint}`,
    })),
  ];
}

function titleKey(title: string): string {
  return title.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

function merge(a: Paper, b: Paper, query: Set<string>): Paper {
  const first = usefulSentences(a, query)[0];
  const second = usefulSentences(b, query)[0];
  const evidenceDifference = (second?.hits ?? 0) - (first?.hits ?? 0);
  const sameEvidence = first && second && canonical(first.text) === canonical(second.text);
  const primary = (evidenceDifference || (sameEvidence ? 0 : b.abstract.length - a.abstract.length)) > 0 ? b : a;
  const secondary = primary === a ? b : a;
  return {
    ...primary,
    doi: primary.doi ?? secondary.doi,
    year: primary.year ?? secondary.year,
    authors: primary.authors.length ? primary.authors : secondary.authors,
    abstractProvider: primary.abstract ? primary.abstractProvider ?? primary.providers[0] : undefined,
    providers: [...new Set([...a.providers, ...b.providers])],
  };
}

function reserve<T>(ranked: T[], limit: number, ...sources: ((item: T) => Provider[])[]): T[] {
  const selected = new Set<T>();
  const represented = new Set<Provider>();
  for (const providers of sources) {
    selected.forEach((item) => providers(item).forEach((provider) => represented.add(provider)));
    for (const item of ranked) {
      const available = providers(item);
      if (selected.size < limit && available.some((provider) => !represented.has(provider))) {
        selected.add(item);
        available.forEach((provider) => represented.add(provider));
      }
    }
  }
  for (const item of ranked) {
    if (selected.size === limit) break;
    selected.add(item);
  }
  return ranked.filter((item) => selected.has(item));
}

function excerptProviders(paper: Paper, hits: number, query: Set<string>): Provider[] {
  const provider = paper.abstractProvider ?? paper.providers[0];
  return provider && hits >= Math.min(2, query.size) ? [provider] : [];
}

export function screen(papers: Paper[], question: string, { limit = 8, balance = true } = {}): Citation[] {
  const query = terms(question);
  const groups: { titles: Set<string>; dois: Set<string>; paper: Paper }[] = [];
  for (const paper of papers) {
    const title = titleKey(paper.title);
    const matches = groups.filter((group) => group.titles.has(title) || (paper.doi && group.dois.has(paper.doi)));
    const group = { titles: new Set([title]), dois: new Set(paper.doi ? [paper.doi] : []), paper };
    for (const match of matches) {
      for (const key of match.titles) group.titles.add(key);
      for (const key of match.dois) group.dois.add(key);
      group.paper = merge(match.paper, group.paper, query);
      groups.splice(groups.indexOf(match), 1);
    }
    groups.push(group);
  }
  const ranked = groups.map(({ paper }) => {
    const titleHits = overlap(query, terms(paper.title));
    const abstractHits = overlap(query, terms(paper.abstract));
    return {
      ...paper,
      relevance: Math.round(100 * (titleHits * 0.64 + abstractHits * 0.36) / Math.max(1, query.size)),
    };
  }).filter((paper) => paper.relevance > 0)
    .sort((a, b) => b.relevance - a.relevance || b.abstract.length - a.abstract.length || a.title.localeCompare(b.title));
  const selected = balance ? reserve(ranked, limit, (paper) => {
    const best = usefulSentences(paper, query)[0];
    return best ? excerptProviders(paper, best.hits, query) : [];
  }, (paper) => paper.providers) : ranked.slice(0, limit);
  return selected.map((paper, i) => ({ ...paper, id: i + 1 }));
}

function usefulSentences(paper: Paper, query: Set<string>) {
  return sentences(paper.abstract).map((text, index) => {
    const hits = overlap(terms(text), query);
    const score = hits * 2 +
      (/\b(results?|found|show|outperform|improv|evaluat|compar|observ|reduc)\w*\b/i.test(text) ? 2 : 0) + index / 100;
    return { text, hits, score };
  }).sort((a, b) => b.score - a.score);
}

export function extract(citations: Citation[], question: string) {
  const query = terms(question);
  const excerpts = citations.flatMap((citation) => {
    const best = usefulSentences(citation, query)[0];
    return best ? [{ text: best.text, citationIds: [citation.id], providers: excerptProviders(citation, best.hits, query) }] : [];
  });
  const unique = excerpts.filter((claim, i) => excerpts.findIndex((item) => item.text === claim.text) === i);
  const possibleLimits = citations.flatMap((citation) => sentences(citation.abstract)
    .filter((text) => /\b(limitation|future (work|research)|remains unclear|open question|not yet known)\b/i.test(text))
    .slice(0, 1).map((text) => `[${citation.id}] “${text}”`)).slice(0, 2);

  return {
    findings: reserve(unique, 5, (item) => item.providers).map(({ text, citationIds }) => ({ text, citationIds })),
    disagreements: contrasts(citations, query),
    openQuestions: possibleLimits.length ? possibleLimits : !excerpts.length ? [
      'Which narrower terms, synonyms, or publication identifiers can surface an abstract for this question?',
    ] : [
      'Do independent studies reproduce these findings on different datasets, populations, or settings?',
      'Which results hold when compared on the same metrics and baselines?',
    ],
  };
}

function contrasts(citations: Citation[], query: Set<string>): string[] {
  if (!citations.some((citation) => citation.abstract)) return ['No abstracts were available to compare. This is a coverage gap, not evidence of agreement.'];
  const positive = /\b(improv\w*|outperform\w*|benefit\w*|gain\w*)\b/i;
  const negative = /\b(no (significant )?(benefit|gain|effect|improvement)|not (significantly )?(improv\w*|outperform\w*)|worse)\b/i;
  const candidates = citations.flatMap((citation) => usefulSentences(citation, query)
    .slice(0, 5).map(({ text }) => ({ id: citation.id, text })));
  for (const a of candidates) {
    if (!negative.test(a.text)) continue;
    const aTerms = terms(a.text);
    const b = candidates.find((candidate) => candidate.id !== a.id && !negative.test(candidate.text) &&
      positive.test(candidate.text) && overlap(aTerms, terms(candidate.text)) >= 4);
    if (b) return [`Possible contrast, not a confirmed disagreement. Compare the methods and outcome definitions: [${a.id}] “${a.text}” [${b.id}] “${b.text}”`];
  }
  return ['No direct disagreement was established from the available abstracts. Similar claims may use different datasets, metrics, or assumptions.'];
}

const canonical = (text: string) => plain(text).toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"');
const numbers = (text: string) => new Set(text.match(/\d+(?:\.\d+)?%?/g) ?? []);
const negates = (text: string) => /\b(no|not|never|fails?|failed|without)\b/i.test(text);

export function critique(drafts: DraftClaim[], citations: Citation[]): Claim[] {
  const byId = new Map(citations.map((item) => [item.id, item]));
  return drafts.map((draft) => {
    const cited = [...new Set(draft.citationIds)];
    const claim = { ...draft, citationIds: cited };
    const sources = cited.map((id) => byId.get(id));
    if (!sources.length || sources.some((paper) => !paper)) {
      return { ...claim, verdict: 'Unsupported', note: 'Missing or invalid citation.' };
    }
    const key = terms(claim.text);
    const claimNumbers = numbers(claim.text);
    let nearest: Claim['evidence'];
    let best = 0;
    for (const paper of sources) {
      if (!paper) continue;
      for (const excerpt of sentences(paper.abstract)) {
        const evidence = { citationId: paper.id, excerpt };
        if (canonical(excerpt) === canonical(claim.text)) {
          return { ...claim, verdict: 'Quoted', note: 'Exact sentence from a cited abstract; not independently validated.', evidence };
        }
        const ratio = overlap(key, terms(excerpt)) / Math.max(1, key.size);
        const excerptNumbers = numbers(excerpt);
        if (ratio > best && ratio >= 0.72 && key.size >= 4 &&
            negates(claim.text) === negates(excerpt) && [...claimNumbers].every((number) => excerptNumbers.has(number))) {
          best = ratio;
          nearest = evidence;
        }
      }
    }
    if (nearest) return { ...claim, verdict: 'Related', note: 'Lexical match only. Check that the source actually entails the claim.', evidence: nearest };
    return { ...claim, verdict: 'Unsupported', note: 'No sufficiently matching excerpt in the cited abstracts.' };
  });
}
