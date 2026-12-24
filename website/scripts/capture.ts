/**
 * Regenerates website/public/screenshots/*.png from the real portal: the
 * server runs in this process on an in-memory Postgres, seeded by seed.ts.
 * Run by hand (`pnpm -F website screenshots`), never in CI.
 */
import { randomBytes } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { chromium, type Page } from 'playwright';
import { createApp } from '../../apps/server/src/app.js';
import { SecretBox } from '../../apps/server/src/auth/secret_box.js';
import { createTestDb } from '../../apps/server/src/test/db.js';
import { createFakeOidc } from '../../apps/server/src/test/fake_oidc.js';
import { FakeYouTrack } from '../../apps/server/src/test/fake_youtrack.js';
import { seed, type Seeded } from './seed.js';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '../public/screenshots');

const shots: Record<string, (page: Page, seeded: Seeded) => Promise<void>> = {
  async task(page) {
    await page.goto('/tasks/shop-2');
    await page.getByText('Changes requested.').waitFor();
  },
  async review(page) {
    await page.goto('/tasks/shop-2');
    await page.getByText('completed').first().waitFor();
    await page.getByText('completed').first().evaluate((el) => el.scrollIntoView({ block: 'start' }));
  },
  async board(page, { boardId }) {
    // Wide enough for every column.
    await page.setViewportSize({ width: 1760, height: 1000 });
    await page.goto(`/boards/${boardId}`);
    await page.getByText('Gift wrapping as an option').waitFor();
  },
  async inbox(page) {
    await page.goto('/inbox');
    await page.getByText('Retry failed webhooks').first().waitFor();
  },
  async project(page) {
    await page.goto('/projects/shop');
    await page.getByText('Spring release').first().waitFor();
  },
  async search(page) {
    await page.goto('/tasks');
    await page.getByText('Partial refunds').waitFor();
    await page.keyboard.press('Control+k');
    await page.keyboard.type('round');
    await page.locator('mark').first().waitFor();
  },
  async external(page) {
    await page.goto('/projects/pay');
    await page.getByText('Card declined without a reason').waitFor();
  },
  async executors(page) {
    await page.setViewportSize({ width: 1440, height: 560 });
    await page.goto('/executors');
    await page.getByText('build-box').first().waitFor();
  },
  async group(page) {
    await page.setViewportSize({ width: 1440, height: 560 });
    await page.goto('/groups');
    await page.getByText('Platform team').first().click();
    await page.getByText('Ben Carter').first().waitFor();
  },
};

const only = process.argv.slice(2);
await mkdir(outDir, { recursive: true });
const { db, close } = await createTestDb();
const oidc = createFakeOidc();
const youtrack = new FakeYouTrack();
const app = createApp({
  db,
  publicUrl: 'https://tracker.example.com',
  oidc,
  webDir: join(here, '../../apps/web/dist'),
  connectors: { box: new SecretBox(randomBytes(32).toString('base64')), http: youtrack.http },
});
const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  const seeded = await seed(app, db, oidc, youtrack);
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    locale: 'en-US',
    colorScheme: 'dark',
  });
  const eq = seeded.cookie.indexOf('=');
  await context.addCookies([{ name: seeded.cookie.slice(0, eq), value: seeded.cookie.slice(eq + 1), url: baseURL }]);
  for (const [name, shoot] of Object.entries(shots)) {
    if (only.length && !only.includes(name)) continue;
    await seeded.keepAlive();
    const page = await context.newPage();
    await shoot(page, seeded);
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(outDir, `${name}.png`) });
    await page.close();
    console.log(name);
  }
} finally {
  await browser.close();
  server.close();
  await close();
}
