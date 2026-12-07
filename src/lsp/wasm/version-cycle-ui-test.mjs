// Observe actual application Workers and integrity-checked WASM across version/history/OFF.
import { chromium, expect } from '@playwright/test';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import process from 'node:process';
import lzString from 'lz-string';
import { installWorkerTrace } from './ui-observation.mjs';
const root = resolve(import.meta.dirname, '../../..');
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:4386';
const sequence = (process.env.PHPANTOM_CYCLE_VERSIONS ?? '7.4,8.5,7.4').split(
	','
);
const manifestPath =
	process.env.PHPANTOM_BATCH_RESULT ??
	resolve(root, 'assets/lsp/phpantom/manifest.json');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const directory = resolve(
	root,
	process.env.PHPANTOM_CYCLE_OUT ?? 'build/version-cycle'
);
await mkdir(directory, { recursive: true });
const save = (name, data) =>
	writeFile(resolve(directory, name), JSON.stringify(data, null, 2) + '\n', {
		flag: 'wx',
	});
const digest = (b) => createHash('sha256').update(b).digest('hex');
const report = {
	baseURL,
	sequence,
	manifestPath,
	startedAt: new Date().toISOString(),
	transitions: [],
	cases: [],
};
await save('START.json', report);
let browser, context, page;
let expired = false;
const timer = setTimeout(() => {
	expired = true;
	browser?.close();
}, 180000);
async function observe(page) {
	await installWorkerTrace(page);
	await page.addInitScript(() => {
		window.__cycleWorkers = [];
		const Original = window.Worker;
		window.Worker = new Proxy(Original, {
			construct(target, args) {
				const worker = Reflect.construct(target, args);
				const entry = { url: String(args[0]), terminated: false };
				const post = worker.postMessage.bind(worker),
					stop = worker.terminate.bind(worker);
				Object.defineProperty(worker, 'postMessage', {
					configurable: true,
					value: (message, ...transfer) => {
						if (message?.type === 'phpantom:bootstrap')
							entry.version = message.phpVersion;
						return post(message, ...transfer);
					},
				});
				worker.terminate = () => {
					entry.terminated = true;
					return stop();
				};
				window.__cycleWorkers.push(entry);
				return worker;
			},
		});
	});
}
async function ready(version, count) {
	await page.waitForFunction(
		({ version, count }) => {
			const workers = window.__phpantomMatrix.workers.filter((w) =>
				w.sent.some((m) => m.method === 'initialize')
			);
			const w = workers.at(-1),
				init = w?.sent.find((m) => m.method === 'initialize');
			return (
				workers.length === count &&
				init.params.initializationOptions.phpVersion === version &&
				w.sent.some((m) => m.method === 'textDocument/didOpen')
			);
		},
		{ version, count },
		{ timeout: 25000 }
	);
	const state = await page.evaluate(() => {
		const workers = window.__phpantomMatrix.workers.filter((w) =>
			w.sent.some((m) => m.method === 'initialize')
		);
		return {
			workers,
			generations: window.__cycleWorkers.filter((w) => w.version),
			href: location.href,
		};
	});
	const w = state.workers.at(-1),
		init = w.sent.find((m) => m.method === 'initialize'),
		response = w.received.find((m) => m.id === init.id);
	expect(response.result.serverInfo.version).toBe(
		manifest.artifacts[version].buildIdentity ?? manifest.buildIdentity
	);
	expect(state.generations.map((g) => g.terminated)).toEqual(
		state.generations.map((_, i) => i !== count - 1)
	);
	report.transitions.push({ version, count, ...state });
}
async function select(version) {
	await page.locator('#select-input-php').click();
	await page.getByRole('option', { name: version, exact: true }).click();
	await expect(page).toHaveURL(
		new RegExp(`[?&]v=${version.replace('.', '\\.')}(?:&|$)`)
	);
}
try {
	browser = await chromium.launch({ timeout: 10000 });
	context = await browser.newContext();
	page = await context.newPage();
	page.setDefaultTimeout(10000);
	await context.tracing.start({
		screenshots: true,
		snapshots: true,
		sources: true,
	});
	await observe(page);
	report.wasm = [];
	await page.route('**/lsp/phpantom/php-*.wasm*', async (route) => {
		const response = await route.fetch({ timeout: 10000 }),
			bytes = await response.body();
		report.wasm.push({
			url: route.request().url(),
			bytes: bytes.length,
			sha256: digest(bytes),
			status: response.status(),
		});
		await route.fulfill({ response, body: bytes });
	});
	const code = '<?php\necho "cycle";\n';
	const params = new URLSearchParams({
		v: sequence[0],
		f: 'console',
		c: lzString.compressToEncodedURIComponent(code),
		retained: 'cycle',
	});
	await page.goto(`${baseURL}/?${params}`, { timeout: 15000 });
	await page.locator('.monaco-editor .view-lines').waitFor();
	await expect(
		page.getByTestId('checkbox-auto-complete').locator('input')
	).toBeChecked();
	let count = 1;
	await ready(sequence[0], count);
	for (const version of sequence.slice(1)) {
		await select(version);
		await ready(version, ++count);
		await expect(page.getByTestId('preview-console')).toHaveText('cycle');
	}
	report.cases.push({
		name: 'default ON and actual fresh Worker cycle',
		status: 'passed',
	});
	await page.goBack();
	await ready(sequence.at(-2), ++count);
	await page.goForward();
	await ready(sequence.at(-1), ++count);
	expect(new URL(page.url()).searchParams.get('retained')).toBe('cycle');
	report.cases.push({
		name: 'URL history and retained query',
		status: 'passed',
	});
	for (const response of report.wasm) {
		const version = new URL(response.url).pathname.match(
			/php-(\d+\.\d+)\.wasm/
		)[1];
		expect({
			bytes: response.bytes,
			sha256: response.sha256,
			status: response.status,
			cacheSHA: new URL(response.url).searchParams.get('sha256'),
		}).toEqual({
			bytes: manifest.artifacts[version].bytes,
			sha256: manifest.artifacts[version].sha256,
			status: 200,
			cacheSHA: manifest.artifacts[version].sha256,
		});
	}
	await context.tracing.stop({ path: resolve(directory, 'cycle.trace.zip') });
	await context.close();
	context = await browser.newContext();
	page = await context.newPage();
	page.setDefaultTimeout(10000);
	await context.tracing.start({
		screenshots: true,
		snapshots: true,
		sources: true,
	});
	await observe(page);
	const requests = [];
	page.on('request', (r) => {
		if (/\/lsp\/phpantom\/.*\.wasm/.test(r.url())) requests.push(r.url());
	});
	params.set('ac', '0');
	params.set(
		'c',
		lzString.compressToEncodedURIComponent('<?php\necho "OFF";\n')
	);
	await page.goto(`${baseURL}/?${params}`, { timeout: 15000 });
	await page.locator('.monaco-editor .view-lines').waitFor();
	await expect(page.getByTestId('preview-console')).toHaveText('OFF');
	await expect(
		page.getByTestId('checkbox-auto-complete').locator('input')
	).not.toBeChecked();
	await select(sequence[1]);
	await expect(page.getByTestId('preview-console')).toHaveText('OFF');
	await page.reload();
	await page.locator('.monaco-editor .view-lines').waitFor();
	await expect(page.getByTestId('preview-console')).toHaveText('OFF');
	const generations = await page.evaluate(() =>
		window.__cycleWorkers.filter((w) => w.version)
	);
	expect({
		requests,
		generations,
		ac: new URL(page.url()).searchParams.get('ac'),
	}).toEqual({ requests: [], generations: [], ac: '0' });
	report.cases.push({
		name: 'ac=0 has no analysis WASM or Worker across version/reload',
		status: 'passed',
		requests,
		generations,
	});
} catch (error) {
	report.error = String(error);
	if (page) {
		report.failure = await page
			.evaluate(() => ({
				url: location.href,
				workers: window.__phpantomMatrix?.workers,
				generations: window.__cycleWorkers,
				body: document.body.innerText,
			}))
			.catch(() => null);
		await page
			.screenshot({ path: resolve(directory, 'failure.png') })
			.catch(() => {});
	}
} finally {
	clearTimeout(timer);
	await context?.tracing
		.stop({ path: resolve(directory, 'final.trace.zip') })
		.catch(() => {});
	await browser?.close();
	report.summary = {
		passed: report.cases.length,
		failed: report.error ? 1 : 0,
		required: 3,
	};
	report.exitCode =
		report.error || expired || report.cases.length !== 3 ? 1 : 0;
	await save('result.json', report);
	if (process.env.PHPANTOM_MATRIX_OUT)
		await writeFile(
			process.env.PHPANTOM_MATRIX_OUT,
			JSON.stringify(report, null, 2) + '\n',
			{ flag: 'wx' }
		);
	await save('EXIT.json', {
		endedAt: new Date().toISOString(),
		passed: report.cases.length,
		required: 3,
		expired,
		exitCode: report.exitCode,
	});
	process.exitCode = report.exitCode;
}
