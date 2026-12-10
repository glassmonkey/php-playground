import { describe, expect, it } from 'vitest';
import {
	reviewedArtifactFor,
	reviewedPhpVersions,
} from '../phpantom/artifact-registry';
import { phpVersionInitializationError } from '../phpantom/php-version.mjs';

const approvedArtifacts: Array<{
	version: string;
	sha: string;
	sourcePatch: string;
	provenance: string;
	bytes?: number;
	buildIdentity?: string;
}> = [
	{
		version: '5.6',
		sha: 'b9e55b7c799e12e53cf5eb74cfbf1da5d4ae38a6be0c47731a6c33ceee6bbf21',
		sourcePatch:
			'5e1e498e2420627340a6e2e0959e9383435d95af3b0dcce0f31b42cf91d5db89',
		provenance:
			'e5ca95cfb6547c397bf1bd206e4bd27a8f958e18bb5b21135ad89b86f2dcef34',
	},
	{
		version: '7.0',
		sha: '01f0e1e7b03f86b7b53e4bc97913ce3f588a7c908b42837c0014e72f65f54c8f',
		sourcePatch:
			'5e1e498e2420627340a6e2e0959e9383435d95af3b0dcce0f31b42cf91d5db89',
		provenance:
			'706cae18c88f61f1b22fa22218977595d67dfb5eb64b0f7197845d894a1d4769',
	},
	{
		version: '7.1',
		sha: 'd9a56cd105271051c9e9d1f00538196c8aa632010578f31f6f77a5d76f5dc6f1',
		sourcePatch:
			'5e1e498e2420627340a6e2e0959e9383435d95af3b0dcce0f31b42cf91d5db89',
		provenance:
			'7c3d8381589de9b1e23e37a5d04af9d938439a447b27cb26eceaacad62655414',
	},
	{
		version: '7.2',
		sha: 'd35972612695c2cef4fbc40e5251c296b1dfe0f4f6131d8d2a0cf8d3f4d1a9de',
		sourcePatch:
			'5e1e498e2420627340a6e2e0959e9383435d95af3b0dcce0f31b42cf91d5db89',
		provenance:
			'1887185db2ea93af61f9c622917a96184f8dc76db2588b9ff9e90a4e7529db1c',
	},
	{
		version: '7.3',
		sha: 'e41d0b43fef26ad5a8c31724ed60e085e3cf2f0e19d2a383e530057e1987c24c',
		sourcePatch:
			'5e1e498e2420627340a6e2e0959e9383435d95af3b0dcce0f31b42cf91d5db89',
		provenance:
			'b7ecc22c029c9238f62beffbfe37400c6d7c2e8cae34f3279c56a3262a638c64',
	},
	{
		version: '7.4',
		sha: 'b863c1c214460ca8951712d719f093028b3a4c2b9686cbefc48bc041f5861d44',
		sourcePatch:
			'5e1e498e2420627340a6e2e0959e9383435d95af3b0dcce0f31b42cf91d5db89',
		provenance:
			'ed235206a31c4f99975ab35588f0047aff44837e370418bb104a697aa18bd262',
	},
	{
		version: '8.0',
		sha: '3457e57b327a02a273b2125b8bc68d5e060d292a41842b29c5bf41b021a18b82',
		sourcePatch:
			'5e1e498e2420627340a6e2e0959e9383435d95af3b0dcce0f31b42cf91d5db89',
		provenance:
			'b83e36b79d5bda51a75ffab132b350e1634b79c6538505e06127133b9688b0c4',
	},
	{
		version: '8.1',
		sha: '816e8458f494184b821d7da7a44c134ae96e7dff4cf7183e3aed281b5e565c06',
		sourcePatch:
			'5e1e498e2420627340a6e2e0959e9383435d95af3b0dcce0f31b42cf91d5db89',
		provenance:
			'17b83e62d1270dd867b9e55ec0d99418b20801bcf14b751f16e89236188b4712',
	},
	{
		version: '8.2',
		sha: '86ebf371ce07a9c3490b90a532a095372b0203f3515d7a45617b40d49670fae6',
		sourcePatch:
			'5e1e498e2420627340a6e2e0959e9383435d95af3b0dcce0f31b42cf91d5db89',
		provenance:
			'ee7bd8f26185c7c05ca3f6ed6809688555bb08d6ed407e42c41588dabb23c19e',
	},
	{
		version: '8.3',
		sha: '9a015f062e438c4adc9c5e3d6d20f5e5fe42e0b1b15a587917ed895647ad5944',
		sourcePatch:
			'5e1e498e2420627340a6e2e0959e9383435d95af3b0dcce0f31b42cf91d5db89',
		provenance:
			'c3f988e8962c38a23c4a023a4da6303d27735334ecdb33226982d9f13a976031',
	},
	{
		version: '8.4',
		sha: '959b86f1a531e26b816f6345bf90f06f267a8ada642fd72ec7525e8c027129d9',
		sourcePatch:
			'5e1e498e2420627340a6e2e0959e9383435d95af3b0dcce0f31b42cf91d5db89',
		provenance:
			'34eb89bd294712c1522476e2f6c819be3e8dd1daa64f437db335881db15b0dc6',
	},
	{
		version: '8.5',
		sha: '061e93556f1a21546fff6d64439401bd6e0ab7dad3ff061f1fc0ee7726de4b1d',
		sourcePatch:
			'5e1e498e2420627340a6e2e0959e9383435d95af3b0dcce0f31b42cf91d5db89',
		provenance:
			'd0a9a2d249b8a130271a85649d53f508c1ca5143d12e9afb35c2fc78cb4e7de9',
	},
	{
		version: '8.6',
		sha: 'ed1d24df2e7932db27c88aa3ae7ddebf34019d60fe60cc662f86bd36bac97769',
		sourcePatch:
			'f51a9e1b35b0eb74dfc6e08345833254a9ab50569fb5b0c32f0bf0ab8d96b756',
		provenance:
			'e36291b507d52a5b7d7543f9dbb92104c457ec2a7282c8228dbd7e69f960af29',
		bytes: 19_915_106,
		buildIdentity: '49b9a751-release-f51a9e1b',
	},
];

describe('reviewed PHPantom preview artifact registry', () => {
	it('binds every supported PHP target to its exact batch-gated artifact and source provenance', () => {
		expect(reviewedPhpVersions()).toEqual(
			approvedArtifacts.map(({ version }) => version)
		);
		for (const expected of approvedArtifacts) {
			expect(reviewedArtifactFor(expected.version)).toEqual({
				phpVersion: expected.version,
				url: `/lsp/phpantom/php-${expected.version}.wasm`,
				sha256: expected.sha,
				bytes: expected.bytes ?? 19_915_106,
				buildIdentity:
					expected.buildIdentity ?? '49b9a751-release-5e1e498e',
				sourceCommit: '49b9a7513ed19cbbfb79d5d08a3f3693ffb2b668',
				sourcePatchSha256: expected.sourcePatch,
				provenanceSha256: expected.provenance,
				stubsCommit: '2049ca3cfa1feabf52db074108fe776a5713cf02',
				stubsArchiveSha256:
					'3ef62542d2f77ad30c7dab7dfa726e57e86dd5e3403780294119cf4f5ca6dcb7',
			});
		}
	});

	it('does not select an artifact for an unsupported PHP target', () => {
		expect(reviewedArtifactFor('9.0')).toBeUndefined();
		expect(reviewedArtifactFor(undefined)).toBeUndefined();
	});

	it('accepts every reviewed target and preserves missing, malformed, and unsupported version errors', () => {
		for (const version of reviewedPhpVersions()) {
			expect(
				phpVersionInitializationError(
					{ phpVersion: version },
					reviewedPhpVersions()
				)
			).toBeUndefined();
		}
		expect(
			phpVersionInitializationError({}, reviewedPhpVersions())
		).toBeUndefined();
		expect(
			phpVersionInitializationError(
				{ phpVersion: '8x' },
				reviewedPhpVersions()
			)
		).toBe(
			'initializationOptions.phpVersion must be a string such as "8.2".'
		);
		for (const version of ['9.0']) {
			expect(
				phpVersionInitializationError(
					{ phpVersion: version },
					reviewedPhpVersions()
				)
			).toContain(`received ${version}`);
		}
	});
});
