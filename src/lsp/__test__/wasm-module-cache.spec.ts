import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Version } from '../../php-wasm/php';
import { reviewedArtifactFor } from '../phpantom/artifact-registry';
let compiledPhpantomModule: typeof import('../phpantom/wasm-module-cache').compiledPhpantomModule;

const artifactSha =
	'b863c1c214460ca8951712d719f093028b3a4c2b9686cbefc48bc041f5861d44';
const artifact85Sha =
	'061e93556f1a21546fff6d64439401bd6e0ab7dad3ff061f1fc0ee7726de4b1d';
const artifactSize = 19_915_106;

function digestBytes(hex: string): ArrayBuffer {
	const bytes = new Uint8Array(
		hex.match(/.{2}/g)?.map((part) => Number.parseInt(part, 16)) ?? []
	);
	return bytes.buffer.slice(
		bytes.byteOffset,
		bytes.byteOffset + bytes.byteLength
	) as ArrayBuffer;
}

describe('compiled PHPantom module cache', () => {
	beforeEach(async () => {
		vi.resetModules();
		({ compiledPhpantomModule } = await import(
			'../phpantom/wasm-module-cache'
		));
	});
	afterEach(() => {
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	it('bounds a stuck download and evicts it for a later attempt', async () => {
		// Arrange
		vi.useFakeTimers();
		const fetchMock = vi
			.spyOn(globalThis, 'fetch')
			.mockImplementation(() => new Promise(() => undefined));
		// Act
		const pending = compiledPhpantomModule('8.5');
		const got = pending.catch((error) => error);
		await vi.advanceTimersByTimeAsync(60_000);
		const error = await got;
		const signal = fetchMock.mock.calls[0][1]?.signal;
		fetchMock.mockResolvedValue({
			ok: true,
			arrayBuffer: async () => new ArrayBuffer(artifactSize),
		} as Response);
		vi.spyOn(crypto.subtle, 'digest').mockResolvedValue(
			digestBytes(artifact85Sha)
		);
		const module = {} as WebAssembly.Module;
		vi.spyOn(WebAssembly, 'compile').mockResolvedValue(module);
		const retried = await compiledPhpantomModule('8.5');
		// Assert
		expect({
			error,
			aborted: signal?.aborted,
			retried,
			attempts: fetchMock.mock.calls.length,
		}).toEqual({
			error: new Error('PHPantom PHP 8.5 WASM loading timed out.'),
			aborted: true,
			retried: module,
			attempts: 2,
		});
	});

	it('shares a verified immutable module by PHP version and artifact SHA', async () => {
		const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
			ok: true,
			arrayBuffer: async () => new ArrayBuffer(artifactSize),
		} as Response);
		const digest = vi
			.spyOn(crypto.subtle, 'digest')
			.mockImplementation(async () => {
				const url = String(fetchMock.mock.calls.at(-1)?.[0]);
				return digestBytes(
					url.includes('php-8.5.wasm') ? artifact85Sha : artifactSha
				);
			});
		const compiled = vi
			.spyOn(WebAssembly, 'compile')
			.mockResolvedValue({} as WebAssembly.Module);

		const first = compiledPhpantomModule('7.4');
		const second = compiledPhpantomModule('7.4');

		expect(second).toBe(first);
		await expect(first).resolves.toBeInstanceOf(Object);
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(fetchMock).toHaveBeenCalledWith(
			`/lsp/phpantom/php-7.4.wasm?sha256=${artifactSha}`,
			{ cache: 'force-cache', signal: expect.any(AbortSignal) }
		);
		expect(digest).toHaveBeenCalledTimes(1);
		expect(compiled).toHaveBeenCalledTimes(1);

		const version85 = compiledPhpantomModule('8.5');
		expect(version85).not.toBe(first);
		await expect(version85).resolves.toBeInstanceOf(Object);
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(fetchMock).toHaveBeenLastCalledWith(
			`/lsp/phpantom/php-8.5.wasm?sha256=${artifact85Sha}`,
			{ cache: 'force-cache', signal: expect.any(AbortSignal) }
		);
		expect(digest).toHaveBeenCalledTimes(2);
		expect(compiled).toHaveBeenCalledTimes(2);
	});

	it('rejects a PHP version outside the app version list before fetching WASM', async () => {
		const fetchMock = vi.spyOn(globalThis, 'fetch');
		await expect(compiledPhpantomModule('9.0' as Version)).rejects.toThrow(
			/PHPantom versioned preview is verified only for PHP 5\.6, 7\.0, 7\.1, 7\.2, 7\.3, 7\.4, 8\.0, 8\.1, 8\.2, 8\.3, 8\.4, 8\.5, 8\.6/
		);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it.each([
		{ version: '7.0' as Version, failure: 'size' },
		{ version: '7.1' as Version, failure: 'sha256' },
	])(
		'evicts a failed $failure verification so the same version can retry',
		async ({ version, failure }) => {
			const artifact = reviewedArtifactFor(version);
			if (!artifact)
				throw new Error(`Missing test artifact for PHP ${version}`);
			const wrongBytes =
				failure === 'size'
					? new ArrayBuffer(1)
					: new ArrayBuffer(artifact.bytes);
			const correctBytes = new ArrayBuffer(artifact.bytes);
			const fetchMock = vi
				.spyOn(globalThis, 'fetch')
				.mockResolvedValueOnce({
					ok: true,
					arrayBuffer: async () => wrongBytes,
				} as Response)
				.mockResolvedValueOnce({
					ok: true,
					arrayBuffer: async () => correctBytes,
				} as Response);
			const digest = vi.spyOn(crypto.subtle, 'digest');
			if (failure === 'sha256') {
				digest
					.mockResolvedValueOnce(
						digestBytes(artifactSha.replace(/^./, '0'))
					)
					.mockResolvedValue(digestBytes(artifact.sha256));
			} else {
				digest.mockResolvedValue(digestBytes(artifact.sha256));
			}
			const compile = vi
				.spyOn(WebAssembly, 'compile')
				.mockResolvedValue({} as WebAssembly.Module);

			await expect(compiledPhpantomModule(version)).rejects.toThrow(
				failure === 'size' ? /size mismatch/ : /SHA-256 mismatch/
			);
			await expect(
				compiledPhpantomModule(version)
			).resolves.toBeInstanceOf(Object);

			expect(fetchMock).toHaveBeenCalledTimes(2);
			expect(digest).toHaveBeenCalledTimes(failure === 'size' ? 1 : 2);
			expect(compile).toHaveBeenCalledTimes(1);
		}
	);
});
