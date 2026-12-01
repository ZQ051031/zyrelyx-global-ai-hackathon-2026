import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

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
  await context.route('https://export.arxiv.org/**', (route) => route.fulfill({
    headers: { 'access-control-allow-origin': '*' },
    contentType: 'application/atom+xml',
    body: `<feed xmlns="http://www.w3.org/2005/Atom"><entry>
      <title>Retrieval and factual accuracy in scholarly answers</title><id>https://arxiv.org/abs/2501.00001</id>
      <summary>Our retrieval experiment compared factual accuracy in scholarly answers against a baseline without documents.</summary>
      <published>2025-01-01T00:00:00Z</published>
      <author><name>Fixture Author</name></author></entry></feed>`,
  }));
  await context.route('https://api.semanticscholar.org/**', (route) => route.fulfill({
    headers: { 'access-control-allow-origin': '*' }, json: { data: [] },
  }));

  await page.goto('./');
  await page.getByRole('button', { name: 'Retrieval & factuality' }).click();
  await expect(page.getByRole('textbox', { name: 'Research question' })).toHaveValue(sample);
  await page.getByRole('button', { name: 'Run briefing' }).click();
  await expect(page.getByRole('status')).toHaveText('Briefing ready.', { timeout: 20_000 });
  await expect(page.getByRole('log')).toContainText('Audit complete: 0 unsupported');
  await expect(page.getByRole('heading', { name: 'Citation ledger' })).toBeVisible();
  await expect(page.getByText(sentence, { exact: false }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: /retrieval and factual accuracy in scholarly answers/i })).toHaveAttribute('href', 'https://arxiv.org/abs/2501.00001');
  await page.getByRole('link', { name: 'Citation 1', exact: true }).click();
  await expect(page).toHaveURL(/#citation-1$/);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /download markdown/i }).click();
  expect((await download).suggestedFilename()).toBe('papertrail-briefing.md');
  expect(errors).toEqual([]);
});

test('live providers return inspectable citations without page errors', async ({ page }) => {
  test.skip(process.env.PAPERTRAIL_LIVE !== '1', 'Optional live scholarly API check');
  const errors = monitor(page);
  await page.goto('./');
  await page.getByRole('button', { name: 'Retrieval & factuality' }).click();
  await page.getByRole('button', { name: 'Run briefing' }).click();
  await expect(page.getByRole('status')).toHaveText('Briefing ready.', { timeout: 32_000 });
  const trace = page.getByRole('log');
  await expect(trace).toContainText('Audit complete:');
  await expect(page.locator('.citation > a').first()).toHaveAttribute('href', /^https:\/\//);
  await expect(page.locator('.finding .verdict').first()).toHaveText('Quoted');
  console.log('Live coverage:', await page.getByRole('list', { name: 'Provider coverage' }).innerText());
  console.log('Live excerpt:', await page.locator('.finding').first().innerText());
  console.log('Live citation:', await page.locator('.citation > a').first().getAttribute('href'));
  console.log('Live source title:', await page.locator('.citation > a').first().innerText());
  console.log('Page console errors:', errors.length);
  expect(errors).toEqual([]);
});
