// Required semantic checks against a production build. No automatic retries.
import { spawn, execFileSync } from 'node:child_process';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import {
	mkdir,
	readFile,
	readdir,
	writeFile,
	chmod,
	stat,
} from 'node:fs/promises';
import { resolve, relative, join } from 'node:path';
import process from 'node:process';
import {
	fetchWithin,
	journalProcess,
	captureSource,
	hashFile,
} from './ui-process.mjs';

import {
	requiredReviewFamilies,
	validateReviewResults,
} from './ui-review-contracts.mjs';

const root = resolve(import.meta.dirname, '../../..');
const directory = resolve(
	root,
	process.env.PHPANTOM_RELEASE_OUT ?? 'build/phpantom-release-evidence'
);
const build = resolve(root, process.env.PHPANTOM_RELEASE_BUILD ?? 'public');
const phase = process.env.PHPANTOM_RELEASE_PHASE ?? 'all';
if (!['all', 'matrix', 'review', 'semantics', 'tail', 'enter'].includes(phase))
	throw new Error('Unknown release phase');
const fetchBudgetMs = Math.min(
	10_000,
	Number(process.env.PHPANTOM_RELEASE_FETCH_TIMEOUT_MS ?? 10_000)
);
if (!Number.isFinite(fetchBudgetMs) || fetchBudgetMs <= 0)
	throw new Error('Invalid fetch budget');
const baseURL =
	process.env.PLAYWRIGHT_BASE_URL ??
	`http://127.0.0.1:${process.env.PHPANTOM_RELEASE_PREVIEW_PORT ?? '4176'}`;
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const git = (...args) =>
	execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
await mkdir(directory, { recursive: true });
async function inventory(path) {
	const rows = [];
	for (const entry of await readdir(path, { withFileTypes: true })) {
		const file = join(path, entry.name);
		if (entry.isDirectory()) rows.push(...(await inventory(file)));
		else
			rows.push({
				path: relative(root, file),
				...(await hashFile(file)),
			});
	}
	return rows.sort((a, b) => a.path.localeCompare(b.path));
}
const sources = [
	'src/lsp/client.ts',
	'src/lsp/on-type-formatting.ts',
	'src/lsp/__test__/client-ontype.spec.ts',
	'src/lsp/wasm/on-type-routing-ui-test.mjs',
	'src/lsp/wasm/on-type-wasi-ui-test.mjs',
	'src/lsp/wasm/version-cycle-ui-test.mjs',
	'src/editor.tsx',
	'src/lsp/natural-middle-completion.ts',
	'src/lsp/editor-context.ts',
	'src/lsp/__test__/natural-middle-completion.spec.ts',
	'src/lsp/__test__/editor-context.spec.ts',
	'src/lsp/__test__/editor-opaque-context.spec.ts',
	'src/lsp/phpantom/artifact-registry.ts',
	'src/lsp/wasm/ui-harness.spec.mjs',
	'src/lsp/wasm/versioned-ui-test.mjs',
	'src/lsp/wasm/review-ui-test.mjs',
	'src/lsp/wasm/ui-observation.mjs',
	'src/lsp/wasm/ui-contracts.mjs',
	'src/lsp/wasm/ui-process.mjs',
	'src/lsp/wasm/ui-review-contracts.mjs',
	'src/lsp/wasm/ui-review-contracts.spec.mjs',
	'src/workers/php-worker.ts',
	'src/lsp/wasm/release-ui-test.mjs',
	'assets/lsp/phpantom/manifest.json',
	'.github/workflows/playwright.yml',
];
const save = async (name, value) => {
	const path = join(directory, name);
	await writeFile(path, JSON.stringify(value, null, 2) + '\n', {
		flag: 'wx',
	});
	await chmod(path, 0o444);
};
// Record the invocation before any fallible source/build capture.
await save('START.json', {
	startedAt: new Date().toISOString(),
	pid: process.pid,
	invocation: process.argv,
	identityFiles: ['HEAD.json', 'capture.json', 'source.json'],
	root,
	phase,
	baseURL,
	build,
	workflowSHA: process.env.GITHUB_SHA ?? null,
	pullRequestHead: process.env.PHPANTOM_SOURCE_HEAD ?? null,
	automaticRetries: 0,
	deadlineSeconds: 420,
});
let head;
let start;
let server;
const overall = new AbortController();
let globalExpired = false;
let serverClosed;
let serverCloseObserved = false;
let serverSpawnError;
const serverLogs = [];
function terminateOwned(child) {
	if (!child?.pid || serverCloseObserved) return;
	try {
		process.kill(-child.pid, 'SIGTERM');
	} catch (error) {
		if (error.code !== 'ESRCH') throw error;
	}
	const timer = setTimeout(() => {
		try {
			process.kill(-child.pid, 'SIGKILL');
		} catch (error) {
			if (error.code !== 'ESRCH') throw error;
		}
	}, 5_000);
	child.once('close', () => clearTimeout(timer));
}
const results = [];
const deadline = setTimeout(() => {
	globalExpired = true;
	overall.abort(
		new DOMException('Global semantic deadline reached', 'TimeoutError')
	);
	terminateOwned(server);
	process.exitCode = 124;
}, 420_000);
async function run(name, args, env, expected) {
	if (globalExpired) throw new Error('Global semantic deadline reached');
	const output = join(directory, `${name}.result.json`);
	const command = [process.execPath, ...args];
	const record = {
		name,
		command,
		environment: env,
		expected,
		startedAt: new Date().toISOString(),
	};
	await save(`${name}.START.json`, record);
	const processResult = await journalProcess(directory, name, command, {
		cwd: root,
		env: {
			...process.env,
			...env,
			PLAYWRIGHT_BASE_URL: baseURL,
			PHPANTOM_MATRIX_OUT: output,
			PHPANTOM_REVIEW_OUT: output,
		},
		timeoutMs: 180_000,
		signal: overall.signal,
	});
	const { exitCode, deadlineReached: expired } = processResult;
	let result;
	try {
		result = JSON.parse(await readFile(output, 'utf8'));
	} catch (error) {
		result = { missingResult: String(error) };
	}
	const summary = result.summary;
	const passed =
		exitCode === 0 &&
		!expired &&
		summary?.passed === expected &&
		summary?.failed === 0 &&
		(!('invalidFixture' in summary) || summary.invalidFixture === 0);
	const terminal = {
		...record,
		finishedAt: new Date().toISOString(),
		exitCode,
		deadlineReached: expired,
		summary,
		passed,
		resultSha256: await readFile(output)
			.then(digest)
			.catch(() => null),
	};
	await save(`${name}.EXIT.json`, terminal);
	results.push(terminal);
	console.log(JSON.stringify(terminal));
	return { ...terminal, result };
}
try {
	start = await captureSource(root, directory);
	head = start.head;
	await save('capture.json', start);
	start.sources = Object.fromEntries(
		await Promise.all(
			sources.map(async (path) => [
				path,
				digest(await readFile(resolve(root, path))),
			])
		)
	);
	start.buildFiles = await inventory(build);
	await save('source.json', start);
	if (!process.env.PLAYWRIGHT_BASE_URL) {
		const url = new URL(baseURL);
		server = spawn(
			process.execPath,
			[
				'node_modules/vite/bin/vite.js',
				'preview',
				'--host',
				url.hostname,
				'--port',
				url.port,
				'--strictPort',
				'--outDir',
				build,
			],
			{ cwd: root, stdio: ['ignore', 'pipe', 'pipe'], detached: true }
		);
		serverClosed = new Promise((resolve) =>
			server.once('close', () => {
				serverCloseObserved = true;
				resolve();
			})
		);
		server.once('error', (error) => {
			serverSpawnError = error;
		});
		server.stdout.on('data', (data) => serverLogs.push(data));
		server.stderr.on('data', (data) => serverLogs.push(data));
		const end = Date.now() + fetchBudgetMs;
		let ready = false;
		while (Date.now() < end) {
			if (serverSpawnError) throw serverSpawnError;
			if (server.exitCode !== null)
				throw new Error(
					'Owned preview failed to start (port may be occupied)'
				);
			try {
				const r = await fetchWithin(
					baseURL,
					end - Date.now(),
					overall.signal
				);
				if (r.ok) {
					ready = true;
					break;
				}
			} catch {}
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
		if (serverSpawnError) throw serverSpawnError;
		if (!ready) throw new Error('Owned preview did not become ready');
	}
	const response = await fetchWithin(baseURL, fetchBudgetMs, overall.signal);
	if (
		digest(new Uint8Array(await response.arrayBuffer())) !==
		digest(await readFile(join(build, 'index.html')))
	)
		throw new Error('Served index differs from journaled production input');
	if (phase === 'tail')
		await run(
			'tail',
			['src/lsp/wasm/versioned-ui-test.mjs'],
			{ PHPANTOM_MATRIX_VERSIONS: '8.5', PHPANTOM_MATRIX_CASES: 'tail' },
			3
		);
	if (phase === 'all' || phase === 'matrix')
		await run(
			'matrix',
			['src/lsp/wasm/versioned-ui-test.mjs'],
			{
				PHPANTOM_MATRIX_VERSIONS: '8.0,8.3,8.5,8.6',
				PHPANTOM_MATRIX_CASES: 'all',
			},
			34
		);
	if (phase === 'all' || phase === 'review') {
		const reviews = [];
		for (const [selection, names] of Object.entries(
			requiredReviewFamilies
		)) {
			const record = await run(
				`review-${selection}`,
				['src/lsp/wasm/review-ui-test.mjs'],
				{ PHPANTOM_REVIEW_CASE: selection },
				names.length
			);
			reviews.push({ selection, ...record });
		}
		// Counts alone cannot detect replacement or duplication of a required case.
		const summary = validateReviewResults(reviews);
		await save('review.aggregate.json', {
			summary,
			selections: reviews.map((record) => record.selection),
			cases: reviews.flatMap((record) => record.result.cases),
		});
	}
	if (phase === 'all' || phase === 'enter') {
		await run(
			'enter',
			['src/lsp/wasm/on-type-wasi-ui-test.mjs'],
			{
				PHPANTOM_ONTYPE_VERSIONS: '5.6,8.5',
				PHPANTOM_ONTYPE_WASI_OUT: join(directory, 'enter-details'),
			},
			25
		);
		await run(
			'routing',
			['src/lsp/wasm/on-type-routing-ui-test.mjs'],
			{
				PHPANTOM_ROUTING_BASELINE: '0',
				PHPANTOM_ROUTING_OUT: join(directory, 'routing-details'),
			},
			4
		);
		await run(
			'cycle',
			['src/lsp/wasm/version-cycle-ui-test.mjs'],
			{ PHPANTOM_CYCLE_OUT: join(directory, 'cycle-details') },
			3
		);
	}

	if (phase === 'semantics')
		await run(
			'semantics',
			['src/lsp/wasm/review-ui-test.mjs'],
			{ PHPANTOM_REVIEW_CASE: 'semantics' },
			5
		);
} catch (error) {
	if (!head)
		head = await readFile(join(directory, 'HEAD.json'), 'utf8')
			.then((text) => JSON.parse(text).head)
			.catch(() => undefined);
	if (!start?.buildFiles)
		await save('startup-error.json', {
			error: String(error),
			errorName: error.name,
			code: error.code ?? null,
		});
	results.push({
		passed: false,
		error: String(error),
		errorName: error.name,
		exitCode: serverSpawnError
			? 127
			: error.name === 'TimeoutError' || overall.signal.aborted
				? 124
				: 1,
	});
} finally {
	clearTimeout(deadline);
	terminateOwned(server);
	if (serverClosed) {
		await serverClosed;
		await writeFile(
			join(directory, 'preview.log'),
			Buffer.concat(serverLogs),
			{ flag: 'wx' }
		);
	}
	const sourceUnchanged =
		!!start?.sources &&
		(
			await Promise.all(
				sources.map(async (path) =>
					readFile(resolve(root, path))
						.then((bytes) => digest(bytes) === start.sources[path])
						.catch(() => false)
				)
			)
		).every(Boolean);
	const headUnchanged =
		!!head &&
		(() => {
			try {
				return git('rev-parse', 'HEAD') === head;
			} catch {
				return false;
			}
		})();
	const binariesUnchanged =
		!!start?.binaryFiles &&
		(
			await Promise.all(
				start.binaryFiles.map(async (row) => {
					try {
						const current = await hashFile(resolve(root, row.path));
						return (
							current.bytes === row.bytes &&
							current.sha256 === row.sha256
						);
					} catch {
						return false;
					}
				})
			)
		).every(Boolean);
	const passed =
		binariesUnchanged &&
		results.length > 0 &&
		results.every((row) => row.passed) &&
		!globalExpired &&
		sourceUnchanged &&
		headUnchanged;
	const exitCode = passed
		? 0
		: globalExpired
			? 124
			: results.find((row) => !row.passed)?.exitCode || 1;
	await save('result.json', { exitCode, passed, results });
	await save('EXIT.json', {
		exitCode,
		finishedAt: new Date().toISOString(),
		head,
		headUnchanged,
		sourceUnchanged,
		binariesUnchanged,
		results,
		passed,
	});
	for (const entry of await readdir(directory))
		if ((await stat(join(directory, entry))).isFile())
			await chmod(join(directory, entry), 0o444);
	process.exitCode = exitCode;
}
