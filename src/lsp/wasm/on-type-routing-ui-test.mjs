// Real CDN Monaco / public LspClient routing; the server is an explicit fixture.
// This does not prove PHPantom WASI generation.
import { chromium, expect } from '@playwright/test';
import ts from 'typescript';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import process from 'node:process';
import { execFileSync } from 'node:child_process';

const root = resolve(import.meta.dirname, '../../..');
const directory = resolve(
	root,
	process.env.PHPANTOM_ROUTING_OUT ?? 'build/on-type-routing'
);
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:4385';
const baseline = process.env.PHPANTOM_ROUTING_BASELINE === '1';
const baselineHead = 'b6be52c6ce48772de6655bc736cba6d330dd67e2';
const client = baseline
	? execFileSync('git', ['show', `${baselineHead}:src/lsp/client.ts`], {
			cwd: root,
			encoding: 'utf8',
		})
	: await readFile(resolve(root, 'src/lsp/client.ts'), 'utf8');
const router = await readFile(
	resolve(root, 'src/lsp/on-type-formatting.ts'),
	'utf8'
);
const digest = (source) => createHash('sha256').update(source).digest('hex');
const transpile = (source) =>
	ts.transpileModule(source, {
		compilerOptions: {
			target: ts.ScriptTarget.ES2020,
			module: ts.ModuleKind.ESNext,
		},
	}).outputText;
await mkdir(directory, { recursive: true });
const save = (name, value) =>
	writeFile(resolve(directory, name), JSON.stringify(value, null, 2) + '\n', {
		flag: 'wx',
	});
const start = {
	startedAt: new Date().toISOString(),
	root,
	baseURL,
	baseline,
	baselineHead: baseline ? baselineHead : null,
	head: execFileSync('git', ['rev-parse', 'HEAD'], {
		cwd: root,
		encoding: 'utf8',
	}).trim(),
	clientSha256: digest(client),
	routerSha256: baseline ? null : digest(router),
	server: 'explicit fake LSP; no WASM feature proof',
	boundMs: 120000,
};
await save('START.json', start);
const report = { ...start, cases: [], responses: [], wasmRequests: [] };
let browser, page;
let expired = false;
const deadline = setTimeout(() => {
	expired = true;
	browser?.close();
}, 120000);
try {
	browser = await chromium.launch({ timeout: 10000 });
	page = await browser.newPage();
	page.setDefaultTimeout(10000);
	page.on('response', (response) => {
		if (/monaco-editor/.test(response.url()))
			report.responses.push({
				url: response.url(),
				status: response.status(),
			});
	});
	page.on('request', (request) => {
		if (/\/lsp\/phpantom\/.*\.wasm/.test(request.url()))
			report.wasmRequests.push(request.url());
	});
	await page.goto(`${baseURL}/?ac=0&v=8.5&f=console`, { timeout: 15000 });
	await page.locator('.monaco-editor .view-lines').waitFor();
	await page.waitForFunction(() =>
		Boolean(
			window.monaco?.editor ??
				window.require?.('vs/editor/editor.main')?.editor
		)
	);
	expect(
		report.responses.some(
			(r) => /monaco-editor@0\.55\.1\//.test(r.url) && r.status === 200
		)
	).toBe(true);
	await page.evaluate(
		async ({ client, router }) => {
			const routerURL = URL.createObjectURL(
				new Blob([router], { type: 'text/javascript' })
			);
			const source = client.replace(
				"'./on-type-formatting'",
				JSON.stringify(routerURL)
			);
			const { LspClient } = await import(
				URL.createObjectURL(
					new Blob([source], { type: 'text/javascript' })
				)
			);
			window.__routingClient = LspClient;
		},
		{ client: transpile(client), router: transpile(router) }
	);
	for (const scenario of [
		{
			name: 'authority',
			first: 'inmemory://first/shared.php',
			second: 'inmemory://second/shared.php',
		},
		{
			name: 'query',
			first: 'inmemory://query/shared.php?a=1',
			second: 'inmemory://query/shared.php?a=2',
		},
		{
			name: 'fragment',
			first: 'inmemory://fragment/shared.php#one',
			second: 'inmemory://fragment/shared.php#two',
		},
		{
			name: 'literal glob path',
			first: 'inmemory://glob/draft%5B1%5D*%7Ba,b%7D%3F.php',
			second: 'inmemory://glob/other.php',
		},
	]) {
		await page.evaluate(async (scenario) => {
			const monaco =
				window.monaco ?? window.require('vs/editor/editor.main');
			class FixtureWorker extends EventTarget {
				sent = [];
				terminated = false;
				postMessage(message) {
					this.sent.push(message);
					if (message.id)
						queueMicrotask(() =>
							this.dispatchEvent(
								new MessageEvent('message', {
									data: {
										jsonrpc: '2.0',
										id: message.id,
										result:
											message.method === 'initialize'
												? {
														capabilities: {
															documentOnTypeFormattingProvider:
																{
																	firstTriggerCharacter:
																		'\n',
																},
														},
													}
												: [],
									},
								})
							)
						);
				}
				terminate() {
					this.terminated = true;
				}
			}
			const source =
				'<?php\n/**\nfunction greet($name) { return $name; }\n';
			window.__routing = [];
			for (const uri of [scenario.first, scenario.second]) {
				const model = monaco.editor.createModel(
					source,
					'php',
					monaco.Uri.parse(uri)
				);
				const container = document.createElement('div');
				Object.assign(container.style, {
					position: 'fixed',
					top: '0',
					left: '0',
					width: '800px',
					height: '250px',
					zIndex: '99999',
				});
				document.body.appendChild(container);
				const editor = monaco.editor.create(container, {
					model,
					formatOnType: true,
					automaticLayout: true,
					tabSize: 4,
					insertSpaces: true,
				});
				const worker = new FixtureWorker();
				const client = await window.__routingClient.connect({
					model,
					monaco,
					worker,
					phpVersion: '8.5',
					onStatus() {},
				});
				window.__routing.push({
					editor,
					model,
					worker,
					client,
					container,
				});
			}
		}, scenario);
		const observations = [];
		for (let index = 0; index < 2; index++) {
			await page.evaluate((index) => {
				const entry = window.__routing[index];
				entry.container.style.zIndex = '100000';
				entry.editor.setPosition({ lineNumber: 2, column: 4 });
				entry.editor.focus();
			}, index);
			expect(
				await page.evaluate(
					(index) => ({
						text: window.__routing[index].model.getValue(),
						position: window.__routing[index].editor.getPosition(),
						focused: window.__routing[index].editor.hasTextFocus(),
					}),
					index
				)
			).toEqual({
				text: '<?php\n/**\nfunction greet($name) { return $name; }\n',
				position: { lineNumber: 2, column: 4 },
				focused: true,
			});
			await page.keyboard.press('Enter');
			await expect
				.poll(() =>
					page.evaluate(
						(index) => window.__routing[index].model.getValue(),
						index
					)
				)
				.toBe(
					'<?php\n/**\n\nfunction greet($name) { return $name; }\n'
				);
			// Drain the browser's key handling and queued RPC reply, without retrying input.
			await page.evaluate(
				() =>
					new Promise((resolve) =>
						requestAnimationFrame(() =>
							requestAnimationFrame(resolve)
						)
					)
			);
			observations.push(
				await page.evaluate((index) => {
					const e = window.__routing[index];
					return {
						uri: e.model.uri.toString(),
						document: e.model.getValue(),
						position: e.editor.getPosition(),
						sent: e.worker.sent,
					};
				}, index)
			);
		}
		const actual = observations.map((o) => ({
			uri: o.uri,
			requests: o.sent.filter(
				(m) => m.method === 'textDocument/onTypeFormatting'
			).length,
			document: o.document,
		}));
		const row = { scenario, observations, actual };
		report.cases.push(row);
		await page.evaluate(() => {
			for (const e of window.__routing) {
				e.client.dispose();
				e.editor.dispose();
				e.model.dispose();
				e.container.remove();
			}
		});
		try {
			expect(actual.map((a) => a.requests)).toEqual([1, 1]);
			for (const o of observations) {
				const change = o.sent
					.filter((m) => m.method === 'textDocument/didChange')
					.at(-1);
				const request = o.sent.find(
					(m) => m.method === 'textDocument/onTypeFormatting'
				);
				expect(request.params).toEqual({
					textDocument: { uri: o.uri },
					position: { line: 2, character: 0 },
					ch: '\n',
					options: { tabSize: 4, insertSpaces: true },
				});
				expect(change.params.contentChanges).toEqual([
					{
						text: '<?php\n/**\n\nfunction greet($name) { return $name; }\n',
					},
				]);
				expect(o.sent.indexOf(change)).toBeLessThan(
					o.sent.indexOf(request)
				);
			}
			row.status = 'passed';
		} catch (error) {
			row.status = 'failed';
			row.error = String(error);
		}
	}
	expect(report.wasmRequests).toEqual([]);
} catch (error) {
	report.error = String(error);
	if (page)
		await page
			.screenshot({ path: resolve(directory, 'failure.png') })
			.catch(() => {});
} finally {
	clearTimeout(deadline);
	await browser?.close();
	report.summary = {
		passed: report.cases.filter((r) => r.status === 'passed').length,
		failed: report.cases.filter((r) => r.status === 'failed').length,
		total: report.cases.length,
		expired,
	};
	report.exitCode =
		report.error ||
		expired ||
		report.summary.failed ||
		report.summary.total !== 4
			? 1
			: 0;
	await save('result.json', report);
	if (process.env.PHPANTOM_MATRIX_OUT)
		await writeFile(
			process.env.PHPANTOM_MATRIX_OUT,
			JSON.stringify(report, null, 2) + '\n',
			{ flag: 'wx' }
		);
	await save('EXIT.json', {
		endedAt: new Date().toISOString(),
		...report.summary,
		exitCode: report.exitCode,
	});
	process.exitCode = report.exitCode;
}
