import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, preview } from 'vite';
import type { AddressInfo } from 'node:net';
import assert from 'node:assert/strict';

export async function withBrowser(stage: string, task: (suite: BrowserSuite) => Promise<void>, output?: string, production = false,
  expectedConsoleError?: (text: string, url: string) => boolean) {
  const root = `evaluation/results/${stage}`;
  await mkdir(root, { recursive: true });
  const out = output ?? process.argv[2] ?? await mkdtemp(join(root, `${new Date().toISOString().replaceAll(':', '-')}-`));
  await mkdir(out, { recursive: true });
  const records: { name: string; status: string; ms: number; error?: string }[] = [];
  const errors: string[] = [];
  const consoleMessages: string[] = [];
  const address = { host: '127.0.0.1', port: 0, strictPort: false };
  const server = production ? await preview({ preview: address }) :
    await createServer({ server: { ...address, middlewareMode: false, hmr: false } });
  let browser: Browser | undefined;
  let version: string | undefined;
  let host: string | undefined;
  const start = performance.now();
  async function check(name: string, step: () => Promise<void>) {
    const before = performance.now();
    try {
      await step();
      records.push({ name, status: 'PASS', ms: Math.round(performance.now() - before) });
      console.log('PASS', name);
    } catch (error) {
      const message = error instanceof Error ? error.stack ?? error.message : String(error);
      records.push({ name, status: 'FAIL', ms: Math.round(performance.now() - before), error: message });
      console.error('FAIL', name, message);
    }
  }
  try {
    if ('listen' in server) await server.listen();
    host = `http://127.0.0.1:${(server.httpServer?.address() as AddressInfo).port}`;
    const instance = await chromium.launch();
    browser = instance;
    version = instance.version();
    const page = async (viewport = { width: 1440, height: 1000 }, mobile = false) => {
      const tab = await instance.newPage({ viewport, isMobile: mobile, deviceScaleFactor: 1, hasTouch: mobile, acceptDownloads: true });
      tab.setDefaultTimeout(8500);
      tab.on('pageerror', error => errors.push(error.stack ?? error.message));
      tab.on('console', message => {
        consoleMessages.push(`${message.type()} ${message.text()}`);
        if (message.type() === 'error' && !expectedConsoleError?.(message.text(), message.location().url)) errors.push(message.text());
      });
      return tab;
    };
    await task({ out, page, host, check });
    await check('No uncaught page or console errors', async () => assert.deepEqual(errors, []));
  } catch (error) {
    errors.push(error instanceof Error ? error.stack ?? error.message : String(error));
  } finally {
    await browser?.close();
    await server.close();
  }
  const passed = !errors.length && records.length > 0 && records.every(record => record.status === 'PASS');
  await writeFile(join(out, 'browser-acceptance.json'), JSON.stringify({
    stage, host, status: passed ? 'PASS' : 'FAIL', browser: version, elapsedMs: Math.round(performance.now() - start),
    records, errors, consoleMessages,
  }, null, 2));
  if (!passed) {
    console.error(errors);
    process.exitCode = 1;
  }
}

interface BrowserSuite {
  out: string;
  host: string;
  page: (viewport?: { width: number; height: number }, mobile?: boolean) => Promise<Page>;
  check: (name: string, step: () => Promise<void>) => Promise<void>;
}

export async function timeline(page: Page, time: number) {
  const slider = page.getByRole('slider', { name: 'Timeline' });
  await slider.evaluate((element, next) => {
    const input = element as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, String(next));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, time);
  await page.waitForFunction(value =>
    Math.abs(Number(document.querySelector('[data-testid=clock]')?.textContent?.split(' ')[0]) - value) < 0.00051, time);
}

export async function exportBatch(page: Page, name = 'JSON') {
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: new RegExp(name) }).click();
  const download = await pending;
  const stream = await download.createReadStream();
  let content = '';
  for await (const data of stream!) content += data.toString();
  return content;
}
