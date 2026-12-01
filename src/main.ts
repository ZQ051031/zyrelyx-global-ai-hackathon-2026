import './style.css';
import type { Activity, Briefing, ModelSettings, Provider } from './model';
import { describeReceipt } from './providers';
import type { WorkerInput, WorkerOutput } from './worker';

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const form = byId<HTMLFormElement>('query-form');
const question = byId<HTMLTextAreaElement>('question');
const run = byId<HTMLButtonElement>('run');
const cancel = byId<HTMLButtonElement>('cancel');
const status = byId('status');
const output = byId('output');
const log = byId('activity-log');
const activityPlaceholder = byId('activity-placeholder');
const stages = [...document.querySelectorAll<HTMLLIElement>('.stages li')];

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function addActivity(event: Activity) {
  activityPlaceholder.hidden = true;
  const stage = stages.find((item) => item.textContent === event.agent);
  if (stage) stage.dataset.status = event.agent === 'Searcher' && stage.dataset.status === 'warning' ? 'warning' : event.status;
  const entry = element('li', undefined, 'event ' + event.status);
  const time = element('time', new Date().toLocaleTimeString([], { hour12: false }));
  entry.append(element('strong', event.agent + (event.provider ? ' · ' + event.provider : '')), time, element('p', event.message));
  const follow = log.scrollHeight - log.scrollTop - log.clientHeight < 50;
  log.append(entry);
  if (follow) log.scrollTop = log.scrollHeight;
}

function listSection(title: string, items: string[]) {
  const section = element('section', undefined, 'report-group');
  section.append(element('h3', title));
  const list = element('ul');
  for (const item of items) list.append(element('li', item));
  section.append(list);
  return section;
}

function escapeMd(text: string) {
  return text.replace(/[\\`*_<>\[\]()#]/g, '\\$&').replace(/[\r\n]+/g, ' ');
}

function citationCoverage(brief: Briefing, provider: Provider) {
  const kept = brief.citations.filter((citation) => citation.providers.includes(provider));
  const abstracts = kept.filter((citation) => citation.abstract && (citation.abstractProvider ?? citation.providers[0]) === provider);
  const quoted = new Set(brief.findings.flatMap((claim) => claim.verdict === 'Quoted' && claim.evidence ? [claim.evidence.citationId] : []));
  return `${kept.length} in ledger · ${abstracts.length} ledger ${abstracts.length === 1 ? 'abstract' : 'abstracts'} · ${abstracts.filter((citation) => quoted.has(citation.id)).length} quoted`;
}

function download(brief: Briefing) {
  const lines = [
    '# PaperTrail evidence briefing', '', escapeMd(brief.question), '',
    `Mode: ${brief.mode} · Abstract-level evidence`, '',
    '## Provider coverage', ...brief.providers.flatMap((item) => [
      `- ${item.provider}: ${item.status} · ${item.retrieved} candidates · ${citationCoverage(brief, item.provider)} · ${item.elapsedMs} ms wall time`,
      ...item.requests.map((request) => '  - ' + escapeMd(describeReceipt(request))),
    ]),
    '', '## Key findings',
    ...brief.findings.flatMap((claim) => [
      `- **${claim.verdict}** — ${escapeMd(claim.text)} ${claim.citationIds.map((id) => `[${id}]`).join(' ')}. ${claim.note}`,
      ...(claim.evidence ? [`  - Evidence [${claim.evidence.citationId}]: “${escapeMd(claim.evidence.excerpt)}”`] : []),
    ]),
    ...(!brief.findings.length ? ['No suitable abstract passages were retrieved.'] : []),
    '', '## Disagreements', ...brief.disagreements.map((item) => '- ' + escapeMd(item)),
    '', '## Open questions', ...brief.openQuestions.map((item) => '- ' + escapeMd(item)),
    '', '## Citations',
    ...brief.citations.map((item) => `- [${item.id}] ${escapeMd(item.title)} (${item.year ?? 'year unknown'}). ${escapeMd(item.authors.join(', '))} — <${item.url}> · Relevance ${item.relevance}/100 · ${item.providers.join(' + ')}` +
      (item.abstract ? ` · Abstract: ${item.abstractProvider ?? item.providers[0]}` : ' · No abstract')),
  ];
  const url = URL.createObjectURL(new Blob([lines.join('\n') + '\n'], { type: 'text/markdown;charset=utf-8' }));
  const link = element('a');
  link.href = url;
  link.download = 'papertrail-briefing.md';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function render(brief: Briefing) {
  const toolbar = element('div', undefined, 'toolbar');
  toolbar.append(element('span', brief.mode === 'extractive' ? 'EXTRACTIVE MODE' : 'MODEL SUMMARIES', 'mode'));
  const exportButton = element('button', 'Download Markdown ↓');
  exportButton.type = 'button';
  exportButton.onclick = () => download(brief);
  toolbar.append(exportButton);
  const coverage = element('ul', undefined, 'coverage');
  coverage.setAttribute('aria-label', 'Provider coverage');
  for (const provider of brief.providers) {
    const item = element('li', `${provider.provider}: ${provider.retrieved} candidates · ${provider.status} · ${citationCoverage(brief, provider.provider)}`, provider.status);
    item.title = `${provider.elapsedMs} ms wall time. See Live trail for individual requests.`;
    coverage.append(item);
  }

  const findings = element('section', undefined, 'report-group');
  findings.append(element('h3', 'Key findings'));
  if (!brief.findings.length) findings.append(element('p', 'No suitable abstract passages were retrieved. Try a narrower question or retry later.', 'muted'));
  for (const claim of brief.findings) {
    const card = element('article', undefined, 'finding');
    card.append(element('strong', claim.verdict, 'verdict ' + claim.verdict.toLowerCase()),
      element('p', claim.verdict === 'Quoted' ? '“' + claim.text + '”' : claim.text));
    const refs = element('div', undefined, 'refs');
    for (const id of claim.citationIds) {
      if (brief.citations.some((item) => item.id === id)) {
        const ref = element('a', `[${id}]`);
        ref.href = '#citation-' + id;
        ref.setAttribute('aria-label', 'Citation ' + id);
        refs.append(ref);
      } else {
        refs.append(element('span', `[${id}] invalid`));
      }
    }
    refs.append(element('span', claim.note));
    card.append(refs);
    if (claim.evidence && claim.verdict !== 'Quoted') {
      const detail = element('details');
      detail.append(element('summary', 'Inspect nearest excerpt'), element('blockquote', claim.evidence.excerpt));
      card.append(detail);
    }
    findings.append(card);
  }
  const sources = element('section', undefined, 'report-group');
  sources.append(element('h3', 'Citation ledger'));
  if (!brief.citations.length) sources.append(element('p', 'No citations found.', 'muted'));
  for (const citation of brief.citations) {
    const card = element('article', undefined, 'citation');
    card.id = 'citation-' + citation.id;
    const link = element('a', `[${citation.id}] ${citation.title} ↗`);
    link.href = citation.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    const authors = citation.authors.slice(0, 4).join(', ') + (citation.authors.length > 4 ? ' et al.' : '');
    card.append(link, element('p', [
      authors, citation.year, citation.providers.join(' + '), `Relevance ${citation.relevance}/100`,
      citation.abstract ? `Abstract: ${citation.abstractProvider ?? citation.providers[0]}` : 'No abstract',
    ].filter(Boolean).join(' · '), 'muted'));
    const details = element('details');
    details.append(element('summary', 'Inspect abstract'), element('p', citation.abstract || 'Abstract not available.'));
    card.append(details);
    sources.append(card);
  }
  output.replaceChildren(toolbar, element('p', brief.question, 'report-question'), coverage, findings,
    listSection('Disagreements', brief.disagreements), listSection('Open questions', brief.openQuestions), sources);
}

const initial = new URL(location.href).searchParams.get('q');
if (initial) question.value = initial.slice(0, 360);
for (const button of document.querySelectorAll<HTMLButtonElement>('.example')) {
  button.onclick = () => {
    question.value = button.dataset.question ?? '';
    question.focus();
  };
}

let worker: Worker | undefined;
function finish(message: string) {
  run.disabled = false;
  cancel.hidden = true;
  status.textContent = message;
}

cancel.onclick = () => {
  worker?.terminate();
  worker = undefined;
  finish('Run canceled.');
  output.replaceChildren(element('p', 'The run was canceled before a briefing was produced.', 'muted'));
};

form.onsubmit = (event) => {
  event.preventDefault();
  if (run.disabled) return;
  if (!question.value.trim()) {
    status.textContent = 'Enter a research question.';
    return;
  }
  const key = byId<HTMLInputElement>('api-key').value.trim();
  const baseUrl = byId<HTMLInputElement>('base-url').value.trim();
  const modelName = byId<HTMLInputElement>('model-name').value.trim();
  let model: ModelSettings | undefined;
  if (key || baseUrl || modelName) {
    if (!key || !modelName || !baseUrl.startsWith('https://')) {
      status.textContent = 'Enter an HTTPS base URL, model, and API key, or leave all three blank.';
      return;
    }
    model = { key, baseUrl, model: modelName };
  }

  run.disabled = true;
  cancel.hidden = false;
  status.textContent = 'Agents running…';
  log.replaceChildren();
  activityPlaceholder.hidden = false;
  for (const stage of stages) delete stage.dataset.status;
  output.replaceChildren(element('p', 'Research in progress. Follow the live trail for updates.', 'muted'));

  if (!worker) worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  const active = worker;
  active.onmessage = ({ data }: MessageEvent<WorkerOutput>) => {
    if (active !== worker) return;
    if (data.kind === 'activity') {
      addActivity(data.event);
    } else if (data.kind === 'briefing') {
      render(data.briefing);
      finish(!data.briefing.citations.length ? 'Completed with no citations.'
        : !data.briefing.findings.length ? 'Citations found; no abstract findings.' : 'Briefing ready.');
    } else {
      finish(data.message);
      output.replaceChildren(element('p', 'No briefing was produced.', 'muted'));
    }
  };
  active.onerror = () => {
    active.terminate();
    worker = undefined;
    finish('Could not start the research worker.');
    output.replaceChildren(element('p', 'No briefing was produced.', 'muted'));
  };
  const input: WorkerInput = { question: question.value, model };
  active.postMessage(input);
};
