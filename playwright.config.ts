import { defineConfig } from '@playwright/test';

const path = '/zyrelyx-global-ai-hackathon-2026/';
const external = process.env.PAPERTRAIL_URL;

export default defineConfig({
  testDir: './tests',
  testMatch: '*.spec.ts',
  timeout: 40_000,
  use: { baseURL: external ?? 'http://localhost:4173' + path },
  webServer: external ? undefined : {
    command: 'npm run preview -- --port 4173 --strictPort',
    url: 'http://localhost:4173' + path,
    timeout: 15_000,
  },
});
