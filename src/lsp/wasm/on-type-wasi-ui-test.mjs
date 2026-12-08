// Natural Enter against the application and actual PHPantom WASI, never a fake provider.
import { chromium, expect } from '@playwright/test';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import process from 'node:process';
import lzString from 'lz-string';
import { installWorkerTrace } from './ui-observation.mjs';
import { expectedPhpTargets, validateMatrixInputs } from './ui-contracts.mjs';

const root = resolve(import.meta.dirname, '../../..');
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:4386';
const directory = resolve(
	root,
	process.env.PHPANTOM_ONTYPE_WASI_OUT ?? 'build/on-type-wasi'
);
const versions = (
	process.env.PHPANTOM_ONTYPE_VERSIONS ?? expectedPhpTargets.join(',')
).split(',');
const manifestPath =
	process.env.PHPANTOM_BATCH_RESULT ??
	resolve(root, 'assets/lsp/phpantom/manifest.json');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
validateMatrixInputs(manifest, versions);
const fixturePath = resolve(
	root,
	'src/lsp/wasm/native-probe/tests/fixtures/on-type-positive-cases.json'
);
const negativePath = resolve(
	root,
	'src/lsp/wasm/native-probe/tests/fixtures/on-type-negative-cases.json'
);
const positives = JSON.parse(await readFile(fixturePath, 'utf8'));
const negatives = JSON.parse(await readFile(negativePath, 'utf8'));
const names = [
	'LF-natural-untyped',
	'LF-natural-typed',
	'LF-class',
	'LF-property',
	'LF-typed-summary',
	'LF-attribute-opaque-unclosed',
	'CRLF-natural-untyped',
	'LF-unicode-prefix',
	'LF-html-no-tag',
	'LF-backtick',
	'LF-nowdoc',
	'LF-heredoc',
	'LF-single-string',
	'LF-double-string',
];
const fixtures = names.map((name) =>
	[...positives, ...negatives].find((f) => f.name === name)
);
expect(fixtures.every(Boolean)).toBe(true);
const eligible = (fixture, version) => {
	const [major, minor] = version.split('.').map(Number);
	return (
		major > fixture.minimumTarget[0] ||
		(major === fixture.minimumTarget[0] &&
			minor >= fixture.minimumTarget[1])
	);
};
const requiredCases = versions.reduce(
	(sum, version) => sum + fixtures.filter((f) => eligible(f, version)).length,
	0
);
const digest = (b) => createHash('sha256').update(b).digest('hex');
await mkdir(directory, { recursive: true });
const save = (name, value) =>
	writeFile(resolve(directory, name), JSON.stringify(value, null, 2) + '\n', {
		flag: 'wx',
	});
const report = {
	baseURL,
	manifestPath,
	versions,
	fixtureSHA: digest(await readFile(fixturePath)),
	negativeFixtureSHA: digest(await readFile(negativePath)),
	startedAt: new Date().toISOString(),
	scope: 'actual WASI natural Enter for the explicitly recorded versions',
	boundMs: 30000 + requiredCases * 30000,
	notApplicable: versions.flatMap((version) =>
		fixtures
			.filter((f) => !eligible(f, version))
			.map((f) => ({
				version,
				fixture: f.name,
				minimumTarget: f.minimumTarget,
				reason: 'declaration syntax requires the fixed native fixture minimum PHP version; not counted as a pass',
			}))
	),
	cases: [],
};
await save('START.json', report);
let browser;
let expired = false;
const timer = setTimeout(() => {
	expired = true;
	browser?.close();
}, report.boundMs);
try {
	browser = await chromium.launch({ timeout: 10000 });
	for (const version of versions) {
		for (const fixture of fixtures.filter((f) => eligible(f, version))) {
			const context = await browser.newContext();
			await context.tracing.start({
				screenshots: true,
				snapshots: true,
				sources: true,
			});
			const page = await context.newPage();
			await installWorkerTrace(page);
			page.setDefaultTimeout(10000);
			const row = {
				version,
				fixture: fixture.name,
				wasm: [],
				events: [],
			};
			report.cases.push(row);
			page.on('pageerror', (e) =>
				row.events.push({ at: Date.now(), error: String(e) })
			);
			await page.route('**/lsp/phpantom/php-*.wasm*', async (route) => {
				const response = await route.fetch({ timeout: 10000 });
				const bytes = await response.body();
				row.wasm.push({
					url: route.request().url(),
					status: response.status(),
					bytes: bytes.length,
					sha256: digest(bytes),
				});
				await route.fulfill({ response, body: bytes });
			});
			try {
				const eol = fixture.source.includes('\r\n') ? '\r\n' : '\n';
				const phpString = (text) =>
					"'" +
					text.replaceAll('\\', '\\\\').replaceAll("'", "\\'") +
					"'";
				const reflection =
					fixture.reflectionKind === 'property'
						? `new \\ReflectionProperty(${fixture.reflectionSymbol.split('::').map(phpString).join(', ')})`
						: `new \\${fixture.reflectionKind === 'class' ? 'ReflectionClass' : 'ReflectionFunction'}(${fixture.reflectionSymbol ? phpString(fixture.reflectionSymbol) : "''"})`;
				const suffix = fixture.expectReflection
					? `echo "\\nDOC:" . (${reflection})->getDocComment();${eol}`
					: '';

				const afterEnter = fixture.source + suffix;
				const offset =
					fixture.source
						.split('\n')
						.slice(0, fixture.position.line)
						.reduce((sum, line) => sum + line.length + 1, 0) +
					fixture.position.character;
				expect(afterEnter.slice(offset - eol.length, offset)).toBe(eol);
				const before =
					afterEnter.slice(0, offset - eol.length) +
					afterEnter.slice(offset);
				const expected = fixture.expectedDocument + suffix;
				const prefix = before.slice(0, offset - eol.length).split('\n');
				const cursor = {
					lineNumber: prefix.length,
					column: prefix.at(-1).replace(/\r$/, '').length + 1,
				};
				row.input = {
					before,
					afterEnter,
					expected,
					cursor,
					reflectionObserver: suffix,
				};
				const params = new URLSearchParams({
					v: version,
					ac: '1',
					f: 'console',
					c: lzString.compressToEncodedURIComponent(before),
				});
				await page.goto(`${baseURL}/?${params}`, { timeout: 15000 });
				await page.locator('.monaco-editor .view-lines').waitFor();
				await page.waitForFunction(
					() =>
						window.__phpantomMatrix.workers.some((w) =>
							w.sent.some(
								(m) => m.method === 'textDocument/didOpen'
							)
						),
					null,
					{ timeout: 25000 }
				);
				const worker = await page.evaluate(() =>
					window.__phpantomMatrix.workers.find((w) =>
						w.sent.some((m) => m.method === 'textDocument/didOpen')
					)
				);
				const initialization = worker.sent.find(
					(m) => m.method === 'initialize'
				);
				const initialized = worker.received.find(
					(m) => m.id === initialization.id
				);
				row.initialize = initialized;
				expect(
					initialized.result.capabilities
						.documentOnTypeFormattingProvider
				).toEqual({ firstTriggerCharacter: '\n' });
				expect(initialized.result.serverInfo.version).toBe(
					manifest.artifacts[version].buildIdentity ??
						manifest.buildIdentity
				);
				expect(
					row.wasm.map((r) => ({ bytes: r.bytes, sha256: r.sha256 }))
				).toEqual([
					{
						bytes: manifest.artifacts[version].bytes,
						sha256: manifest.artifacts[version].sha256,
					},
				]);
				await page.evaluate((cursor) => {
					const m =
						window.monaco ??
						window.require('vs/editor/editor.main');
					const editor = m.editor.getEditors()[0];
					editor.setPosition(cursor);
					editor.focus();
				}, cursor);
				row.before = await page.evaluate(() => {
					const m =
						window.monaco ??
						window.require('vs/editor/editor.main');
					const e = m.editor.getEditors()[0];
					return {
						text: e.getValue(),
						cursor: e.getPosition(),
						version: e.getModel().getVersionId(),
						focused: e.hasTextFocus(),
						formatOnType: e.getOption(
							m.editor.EditorOption.formatOnType
						),
						options: e.getModel().getOptions(),
					};
				});
				expect({
					text: row.before.text,
					cursor: row.before.cursor,
					focused: row.before.focused,
					formatOnType: row.before.formatOnType,
				}).toEqual({
					text: before,
					cursor,
					focused: true,
					formatOnType: true,
				});
				await page.keyboard.press('Enter');
				await page.waitForFunction(() => {
					const w = window.__phpantomMatrix.workers.find((w) =>
						w.sent.some((m) => m.method === 'textDocument/didOpen')
					);
					const r = w.sent.find(
						(m) => m.method === 'textDocument/onTypeFormatting'
					);
					return r && w.received.some((m) => m.id === r.id);
				});
				await expect
					.poll(() =>
						page.evaluate(() => {
							const m =
								window.monaco ??
								window.require('vs/editor/editor.main');
							return m.editor.getEditors()[0].getValue();
						})
					)
					.toBe(expected);
				row.worker = await page.evaluate(() =>
					window.__phpantomMatrix.workers.find((w) =>
						w.sent.some((m) => m.method === 'textDocument/didOpen')
					)
				);
				const request = row.worker.sent.find(
					(m) => m.method === 'textDocument/onTypeFormatting'
				);
				row.response = row.worker.received.find(
					(m) => m.id === request.id
				);
				expect(request.params).toEqual({
					textDocument: {
						uri: row.worker.sent.find(
							(m) => m.method === 'textDocument/didOpen'
						).params.textDocument.uri,
					},
					position: fixture.position,
					ch: '\n',
					options: {
						tabSize: row.before.options.tabSize,
						insertSpaces: row.before.options.insertSpaces,
					},
				});
				expect(row.response.result).toEqual(fixture.expectedEdits);
				const requestIndex = row.worker.sent.indexOf(request);
				row.latestChangeBeforeRequest = row.worker.sent
					.slice(0, requestIndex)
					.filter((m) => m.method === 'textDocument/didChange')
					.at(-1);
				expect(
					row.latestChangeBeforeRequest.params.contentChanges
				).toEqual([{ text: afterEnter }]);
				expect(
					row.latestChangeBeforeRequest.params.textDocument.version
				).toBe(row.before.version + 1);
				if (fixture.expectedStdout) {
					await expect(
						page.getByTestId('preview-console')
					).toHaveText(
						fixture.expectedStdout +
							'\nDOC:' +
							fixture.expectReflection
					);
					row.execution = await page
						.getByTestId('preview-console')
						.innerText();
				}
				row.document = await page.evaluate(() => {
					const monaco =
						window.monaco ??
						window.require('vs/editor/editor.main');
					return monaco.editor.getEditors()[0].getValue();
				});
				expect(row.document).toBe(expected);
				row.visiblePreview = await page
					.getByTestId('preview-console')
					.allTextContents();
				row.status = 'passed';
			} catch (error) {
				row.status = 'failed';
				row.error = String(error);
				row.state = await page
					.evaluate(() => {
						const m =
							window.monaco ??
							window.require?.('vs/editor/editor.main');
						const e = m?.editor.getEditors()[0];
						return {
							text: e?.getValue(),
							cursor: e?.getPosition(),
							version: e?.getModel().getVersionId(),
							workers: window.__phpantomMatrix?.workers,
							preview: document.querySelector(
								'[data-testid="preview-console"]'
							)?.textContent,
						};
					})
					.catch(() => null);
				await page
					.screenshot({
						path: resolve(
							directory,
							`${version}-${fixture.name}.png`
						),
					})
					.catch(() => {});
			} finally {
				await context.tracing.stop({
					path: resolve(
						directory,
						`${version}-${fixture.name}.trace.zip`
					),
				});
				await context.close();
				await save(`${version}-${fixture.name}.json`, row);
			}
			if (row.status === 'failed')
				throw new Error(`First failure: ${version} ${fixture.name}`);
		}
	}
} catch (error) {
	report.error = String(error);
} finally {
	clearTimeout(timer);
	await browser?.close();
	report.summary = {
		passed: report.cases.filter((r) => r.status === 'passed').length,
		failed: report.cases.filter((r) => r.status === 'failed').length,
		required: requiredCases,
		expired,
	};
	report.exitCode =
		report.error ||
		expired ||
		report.summary.failed ||
		report.cases.length !== report.summary.required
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
