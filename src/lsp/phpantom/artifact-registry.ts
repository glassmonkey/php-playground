import type { Version } from '../../php-wasm/php';

export type PhpantomWorkerBootstrapMessage = {
	type: 'phpantom:bootstrap';
	phpVersion: Version;
	module?: WebAssembly.Module;
	error?: string;
};

export function isPhpantomWorkerBootstrapMessage(
	value: unknown
): value is PhpantomWorkerBootstrapMessage {
	if (typeof value !== 'object' || value === null || Array.isArray(value))
		return false;
	const message = value as Record<string, unknown>;
	return (
		message.type === 'phpantom:bootstrap' &&
		typeof message.phpVersion === 'string' &&
		(message.module === undefined ||
			message.module instanceof WebAssembly.Module) &&
		(message.error === undefined || typeof message.error === 'string')
	);
}

export type ReviewedArtifact = {
	phpVersion: Version;
	url: string;
	sha256: string;
	bytes: number;
	buildIdentity: string;
	sourceCommit: string;
	sourcePatchSha256: string;
	provenanceSha256: string;
	stubsCommit: string;
	stubsArchiveSha256: string;
};

const sourceCommit = '49b9a7513ed19cbbfb79d5d08a3f3693ffb2b668';
const stubsCommit = '2049ca3cfa1feabf52db074108fe776a5713cf02';
const stubsArchiveSha256 =
	'3ef62542d2f77ad30c7dab7dfa726e57e86dd5e3403780294119cf4f5ca6dcb7';
const buildIdentity = '49b9a751-release-5e1e498e';

// The reviewed versioned artifact bytes are committed under assets/lsp/phpantom
// and pinned in manifest.json.
export const reviewedPhpantomArtifacts = {
	'5.6': {
		phpVersion: '5.6',
		url: '/lsp/phpantom/php-5.6.wasm',
		sha256: 'b9e55b7c799e12e53cf5eb74cfbf1da5d4ae38a6be0c47731a6c33ceee6bbf21',
		bytes: 19_915_106,
		buildIdentity,
		sourceCommit,
		sourcePatchSha256:
			'5e1e498e2420627340a6e2e0959e9383435d95af3b0dcce0f31b42cf91d5db89',
		provenanceSha256:
			'e5ca95cfb6547c397bf1bd206e4bd27a8f958e18bb5b21135ad89b86f2dcef34',
		stubsCommit,
		stubsArchiveSha256,
	},
	'7.0': {
		phpVersion: '7.0',
		url: '/lsp/phpantom/php-7.0.wasm',
		sha256: '01f0e1e7b03f86b7b53e4bc97913ce3f588a7c908b42837c0014e72f65f54c8f',
		bytes: 19_915_106,
		buildIdentity,
		sourceCommit,
		sourcePatchSha256:
			'5e1e498e2420627340a6e2e0959e9383435d95af3b0dcce0f31b42cf91d5db89',
		provenanceSha256:
			'706cae18c88f61f1b22fa22218977595d67dfb5eb64b0f7197845d894a1d4769',
		stubsCommit,
		stubsArchiveSha256,
	},
	'7.1': {
		phpVersion: '7.1',
		url: '/lsp/phpantom/php-7.1.wasm',
		sha256: 'd9a56cd105271051c9e9d1f00538196c8aa632010578f31f6f77a5d76f5dc6f1',
		bytes: 19_915_106,
		buildIdentity,
		sourceCommit,
		sourcePatchSha256:
			'5e1e498e2420627340a6e2e0959e9383435d95af3b0dcce0f31b42cf91d5db89',
		provenanceSha256:
			'7c3d8381589de9b1e23e37a5d04af9d938439a447b27cb26eceaacad62655414',
		stubsCommit,
		stubsArchiveSha256,
	},
	'7.2': {
		phpVersion: '7.2',
		url: '/lsp/phpantom/php-7.2.wasm',
		sha256: 'd35972612695c2cef4fbc40e5251c296b1dfe0f4f6131d8d2a0cf8d3f4d1a9de',
		bytes: 19_915_106,
		buildIdentity,
		sourceCommit,
		sourcePatchSha256:
			'5e1e498e2420627340a6e2e0959e9383435d95af3b0dcce0f31b42cf91d5db89',
		provenanceSha256:
			'1887185db2ea93af61f9c622917a96184f8dc76db2588b9ff9e90a4e7529db1c',
		stubsCommit,
		stubsArchiveSha256,
	},
	'7.3': {
		phpVersion: '7.3',
		url: '/lsp/phpantom/php-7.3.wasm',
		sha256: 'e41d0b43fef26ad5a8c31724ed60e085e3cf2f0e19d2a383e530057e1987c24c',
		bytes: 19_915_106,
		buildIdentity,
		sourceCommit,
		sourcePatchSha256:
			'5e1e498e2420627340a6e2e0959e9383435d95af3b0dcce0f31b42cf91d5db89',
		provenanceSha256:
			'b7ecc22c029c9238f62beffbfe37400c6d7c2e8cae34f3279c56a3262a638c64',
		stubsCommit,
		stubsArchiveSha256,
	},
	'7.4': {
		phpVersion: '7.4',
		url: '/lsp/phpantom/php-7.4.wasm',
		sha256: 'b863c1c214460ca8951712d719f093028b3a4c2b9686cbefc48bc041f5861d44',
		bytes: 19_915_106,
		buildIdentity,
		sourceCommit,
		sourcePatchSha256:
			'5e1e498e2420627340a6e2e0959e9383435d95af3b0dcce0f31b42cf91d5db89',
		provenanceSha256:
			'ed235206a31c4f99975ab35588f0047aff44837e370418bb104a697aa18bd262',
		stubsCommit,
		stubsArchiveSha256,
	},
	'8.0': {
		phpVersion: '8.0',
		url: '/lsp/phpantom/php-8.0.wasm',
		sha256: '3457e57b327a02a273b2125b8bc68d5e060d292a41842b29c5bf41b021a18b82',
		bytes: 19_915_106,
		buildIdentity,
		sourceCommit,
		sourcePatchSha256:
			'5e1e498e2420627340a6e2e0959e9383435d95af3b0dcce0f31b42cf91d5db89',
		provenanceSha256:
			'b83e36b79d5bda51a75ffab132b350e1634b79c6538505e06127133b9688b0c4',
		stubsCommit,
		stubsArchiveSha256,
	},
	'8.1': {
		phpVersion: '8.1',
		url: '/lsp/phpantom/php-8.1.wasm',
		sha256: '816e8458f494184b821d7da7a44c134ae96e7dff4cf7183e3aed281b5e565c06',
		bytes: 19_915_106,
		buildIdentity,
		sourceCommit,
		sourcePatchSha256:
			'5e1e498e2420627340a6e2e0959e9383435d95af3b0dcce0f31b42cf91d5db89',
		provenanceSha256:
			'17b83e62d1270dd867b9e55ec0d99418b20801bcf14b751f16e89236188b4712',
		stubsCommit,
		stubsArchiveSha256,
	},
	'8.2': {
		phpVersion: '8.2',
		url: '/lsp/phpantom/php-8.2.wasm',
		sha256: '86ebf371ce07a9c3490b90a532a095372b0203f3515d7a45617b40d49670fae6',
		bytes: 19_915_106,
		buildIdentity,
		sourceCommit,
		sourcePatchSha256:
			'5e1e498e2420627340a6e2e0959e9383435d95af3b0dcce0f31b42cf91d5db89',
		provenanceSha256:
			'ee7bd8f26185c7c05ca3f6ed6809688555bb08d6ed407e42c41588dabb23c19e',
		stubsCommit,
		stubsArchiveSha256,
	},
	'8.3': {
		phpVersion: '8.3',
		url: '/lsp/phpantom/php-8.3.wasm',
		sha256: '9a015f062e438c4adc9c5e3d6d20f5e5fe42e0b1b15a587917ed895647ad5944',
		bytes: 19_915_106,
		buildIdentity,
		sourceCommit,
		sourcePatchSha256:
			'5e1e498e2420627340a6e2e0959e9383435d95af3b0dcce0f31b42cf91d5db89',
		provenanceSha256:
			'c3f988e8962c38a23c4a023a4da6303d27735334ecdb33226982d9f13a976031',
		stubsCommit,
		stubsArchiveSha256,
	},
	'8.4': {
		phpVersion: '8.4',
		url: '/lsp/phpantom/php-8.4.wasm',
		sha256: '959b86f1a531e26b816f6345bf90f06f267a8ada642fd72ec7525e8c027129d9',
		bytes: 19_915_106,
		buildIdentity,
		sourceCommit,
		sourcePatchSha256:
			'5e1e498e2420627340a6e2e0959e9383435d95af3b0dcce0f31b42cf91d5db89',
		provenanceSha256:
			'34eb89bd294712c1522476e2f6c819be3e8dd1daa64f437db335881db15b0dc6',
		stubsCommit,
		stubsArchiveSha256,
	},
	'8.5': {
		phpVersion: '8.5',
		url: '/lsp/phpantom/php-8.5.wasm',
		sha256: '061e93556f1a21546fff6d64439401bd6e0ab7dad3ff061f1fc0ee7726de4b1d',
		bytes: 19_915_106,
		buildIdentity,
		sourceCommit,
		sourcePatchSha256:
			'5e1e498e2420627340a6e2e0959e9383435d95af3b0dcce0f31b42cf91d5db89',
		provenanceSha256:
			'd0a9a2d249b8a130271a85649d53f508c1ca5143d12e9afb35c2fc78cb4e7de9',
		stubsCommit,
		stubsArchiveSha256,
	},
	'8.6': {
		phpVersion: '8.6',
		url: '/lsp/phpantom/php-8.6.wasm',
		sha256: 'ed1d24df2e7932db27c88aa3ae7ddebf34019d60fe60cc662f86bd36bac97769',
		bytes: 19_915_106,
		buildIdentity: '49b9a751-release-f51a9e1b',
		sourceCommit,
		sourcePatchSha256:
			'f51a9e1b35b0eb74dfc6e08345833254a9ab50569fb5b0c32f0bf0ab8d96b756',
		provenanceSha256:
			'e36291b507d52a5b7d7543f9dbb92104c457ec2a7282c8228dbd7e69f960af29',
		stubsCommit,
		stubsArchiveSha256,
	},
} as const satisfies Partial<Record<Version, ReviewedArtifact>>;

export function reviewedArtifactFor(
	version: string | undefined
): ReviewedArtifact | undefined {
	if (!version) return undefined;
	return reviewedPhpantomArtifacts[
		version as keyof typeof reviewedPhpantomArtifacts
	];
}

export function reviewedPhpVersions(): Version[] {
	return Object.keys(reviewedPhpantomArtifacts) as Version[];
}
