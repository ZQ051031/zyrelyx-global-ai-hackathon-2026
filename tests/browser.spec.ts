import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { join } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';

const sample = 'How does retrieval augmented generation affect factual accuracy?';
const sentence = 'Retrieval augmented generation improves factual accuracy when relevant source passages are provided to the model.';

function monitor(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

test('build runs a no-key briefing, audits a finding, and exports it', async ({ page, context }) => {
  const errors = monitor(page);
  await context.route('https://api.openalex.org/**', (route) => route.fulfill({
    headers: { 'access-control-allow-origin': '*' },
    json: { results: [{
      display_name: 'Factual accuracy of retrieval augmented generation',
      doi: 'https://doi.org/10.1234/fixture',
      publication_year: 2025,
      abstract_inverted_index: Object.fromEntries(sentence.split(' ').map((word, i) => [word, [i]])),
    }] },
  }));
  await context.route('https://api.datacite.org/**', (route) => route.fulfill({
    headers: { 'access-control-allow-origin': '*' },
    json: { data: [{ attributes: {
      titles: [{ title: 'Retrieval and factual accuracy in scholarly answers' }],
      doi: '10.48550/arxiv.2501.00001',
      descriptions: [{ descriptionType: 'Abstract', description: 'Our retrieval experiment compared factual accuracy in scholarly answers against a baseline without documents.' }],
      publicationYear: 2025, creators: [{ name: 'Fixture Author' }],
    } }] },
  }));
  await context.route('https://api.semanticscholar.org/**', (route) => route.fulfill({
    headers: { 'access-control-allow-origin': '*' }, json: { data: [] },
  }));
  await context.route('https://api.crossref.org/**', (route) => route.fulfill({
    headers: { 'access-control-allow-origin': '*' },
    json: { message: { items: [{
      DOI: '10.5678/fixture',
      title: ['Comparing factual errors in generated answers'],
      abstract: '<jats:p>We report that factual errors decreased after evidence retrieval &amp; cite verification in generated answers.</jats:p>',
    }] } },
  }));

  await page.goto('./');
  await page.getByRole('button', { name: 'Retrieval & factuality' }).click();
  await expect(page.getByRole('textbox', { name: 'Research question' })).toHaveValue(sample);
  const arxivRequest = context.waitForEvent('request', { predicate: (request) => request.url().startsWith('https://api.datacite.org/') });
  await page.getByRole('button', { name: 'Run briefing' }).click();
  expect(new URL((await arxivRequest).url()).searchParams.get('sort')).toBe('relevance');
  await expect(page.getByRole('status')).toHaveText('Briefing ready.', { timeout: 20_000 });
  await expect(page.getByRole('log')).toContainText('Audit complete: 0 unsupported');
  await expect(page.getByRole('heading', { name: 'Citation ledger' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Provider coverage' })).toContainText('OpenAlex: 2 candidates · available · 1 in ledger · 1 ledger abstract');
  await expect(page.getByRole('list', { name: 'Provider coverage' })).toContainText('arXiv: 2 candidates · available · 1 in ledger · 1 ledger abstract');
  await expect(page.getByRole('list', { name: 'Provider coverage' })).toContainText('Crossref: 2 candidates · available · 1 in ledger · 1 ledger abstract · 1 quoted');
  await expect(page.getByText(sentence, { exact: false }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: /retrieval and factual accuracy in scholarly answers/i })).toHaveAttribute('href', 'https://arxiv.org/abs/2501.00001');
  await page.getByRole('link', { name: 'Citation 1', exact: true }).click();
  await expect(page).toHaveURL(/#citation-1$/);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /download markdown/i }).click();
  const exported = await download;
  expect(exported.suggestedFilename()).toBe('papertrail-briefing.md');
  expect(await readFile(await exported.path(), 'utf8')).toContain('arXiv: available · 2 candidates · 1 in ledger · 1 ledger abstract');
  expect(await readFile(await exported.path(), 'utf8')).toContain('Crossref: available · 2 candidates · 1 in ledger · 1 ledger abstract · 1 quoted');
  expect(errors).toEqual([]);
});

test('a canceled run can be replaced with an honest empty briefing', async ({ page, context }) => {
  const errors = monitor(page);
  let release: () => void = () => {};
  const pending = new Promise<void>((resolve) => { release = resolve; });
  let canceled = false;
  await context.route(/https:\/\/(api\.openalex\.org|api\.datacite\.org|api\.semanticscholar\.org|api\.crossref\.org)\//, async (route) => {
    if (!canceled) {
      await pending;
      await route.abort().catch(() => {});
      return;
    }
    const host = new URL(route.request().url()).hostname;
    await route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: host === 'api.openalex.org' ? { results: [] } : host === 'api.crossref.org' ? { message: { items: [] } } : { data: [] },
    });
  });
  await page.goto('./');
  await page.getByRole('button', { name: 'Retrieval & factuality' }).click();
  await page.getByRole('button', { name: 'Run briefing' }).click();
  await expect(page.getByRole('log')).toContainText('Searching:');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('status')).toHaveText('Run canceled.');
  canceled = true;
  release();
  await page.getByRole('button', { name: 'Run briefing' }).click();
  await expect(page.getByRole('status')).toHaveText('Completed with no citations.');
  await expect(page.getByRole('list', { name: 'Provider coverage' }).getByRole('listitem')).toHaveText([
    'OpenAlex: 0 candidates · empty · 0 in ledger · 0 ledger abstracts · 0 quoted',
    'arXiv: 0 candidates · empty · 0 in ledger · 0 ledger abstracts · 0 quoted',
    'Semantic Scholar: 0 candidates · empty · 0 in ledger · 0 ledger abstracts · 0 quoted',
    'Crossref: 0 candidates · empty · 0 in ledger · 0 ledger abstracts · 0 quoted',
  ]);
  await expect(page.getByText(/coverage gap/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('live providers return inspectable citations without page errors', async ({ page }) => {
  test.skip(process.env.PAPERTRAIL_LIVE !== '1', 'Optional live scholarly API check');
  const errors = monitor(page);
  const response = await page.goto('./');
  expect(response?.status()).toBe(200);
  await page.getByRole('button', { name: 'Retrieval & factuality' }).click();
  await page.getByRole('button', { name: 'Run briefing' }).click();
  await expect(page.getByRole('status')).toHaveText('Briefing ready.', { timeout: 32_000 });
  const trace = page.getByRole('log');
  await expect(trace).toContainText('Audit complete:');
  await expect(page.locator('.citation > a').first()).toHaveAttribute('href', /^https:\/\//);
  await expect(page.locator('.finding .verdict').first()).toHaveText('Quoted');
  const ledger = await page.locator('.citation').allTextContents();
  const labels = await page.locator('.finding .verdict').allTextContents();
  const traceText = await trace.innerText();
  const findings = await page.locator('.finding').allInnerTexts();
  const providers = await page.getByRole('list', { name: 'Provider coverage' }).getByRole('listitem').allInnerTexts();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /download markdown/i }).click();
  const exported = await download;
  expect(exported.suggestedFilename()).toBe('papertrail-briefing.md');
  console.log('Document HTTP:', response?.status());
  console.log('Live coverage:', providers.join('\n'));
  console.log('Live trace:', traceText);
  const citationMetadata = await page.locator('.citation > a + p').allTextContents();
  console.log('Ranked sources:', citationMetadata.join('\n'));
  console.log('Audit labels:', labels.join(', '));
  console.log('Live excerpt:', findings[0]);
  const artifacts = process.env.PAPERTRAIL_ARTIFACTS_DIR;
  if (artifacts) {
    await exported.saveAs(join(artifacts, 'papertrail-briefing.md'));
    await writeFile(join(artifacts, 'live-report.json'), JSON.stringify({
      url: page.url(), httpStatus: response?.status(), providers, ledger, labels, findings, trace: traceText, errors,
    }, null, 2));
    await page.screenshot({ path: join(artifacts, 'papertrail-live.png'), fullPage: true });
  }
  const quoted = new Set(await page.locator('.finding:has(.verdict.quoted) .refs a').evaluateAll((links) =>
    links.map((link) => Number(link.getAttribute('href')?.replace('#citation-', '')))));
  expect(providers.map((line) => line.split(':')[0])).toEqual(['OpenAlex', 'arXiv', 'Semantic Scholar', 'Crossref']);
  for (const line of providers) {
    const provider = line.split(':')[0];
    const abstractCount = citationMetadata.filter((entry) => entry.endsWith('Abstract: ' + provider)).length;
    expect(line).toContain(`· ${abstractCount} ledger ${abstractCount === 1 ? 'abstract' : 'abstracts'}`);
    const quoteCount = citationMetadata.filter((entry, index) => quoted.has(index + 1) && entry.endsWith('Abstract: ' + provider)).length;
    expect(line).toContain(`· ${quoteCount} quoted`);
  }
  console.log('Page console errors:', errors.length);
  expect(errors).toEqual([]);
});
