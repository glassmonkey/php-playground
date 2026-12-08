// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
	requiredReviewFamilies,
	validateReviewResults,
} from './ui-review-contracts.mjs';

// Named fixtures are the fixed review contract, not a returned runtime result.
function completedFamilies() {
	return Object.entries(requiredReviewFamilies).map(([selection, names]) => ({
		selection,
		exitCode: 0,
		deadlineReached: false,
		result: {
			selection,
			fullRequiredCaseCount: 54,
			summary: { passed: names.length, failed: 0, invalidFixture: 0 },
			cases: names.map((name) => ({ name, status: 'passed' })),
		},
	}));
}

describe('required review family coverage', () => {
	it.each([false, true])(
		'accepts every named case once, reversed=%s',
		(reversed) => {
			// Arrange
			const sut = validateReviewResults;
			const records = completedFamilies();
			const input = reversed ? records.reverse() : records;
			const want = { passed: 54, failed: 0, invalidFixture: 0 };
			// Act
			const got = sut(input);
			// Assert
			expect(got).toEqual(want);
		}
	);
	it.each([
		{ name: 'missing family', corrupt: (rows) => rows.slice(1) },
		{ name: 'duplicate family', corrupt: (rows) => [...rows, rows[0]] },
		{
			name: 'unexpected family',
			corrupt: (rows) => {
				rows[0].selection = 'unreviewed';
				return rows;
			},
		},
		{
			name: 'failed child despite complete-looking JSON',
			corrupt: (rows) => {
				rows[0].exitCode = 124;
				return rows;
			},
		},
		{
			name: 'child deadline despite zero exit',
			corrupt: (rows) => {
				rows[0].deadlineReached = true;
				return rows;
			},
		},
		{
			name: 'wrong reported selector',
			corrupt: (rows) => {
				rows[0].result.selection = 'startup';
				return rows;
			},
		},
		{
			name: 'wrong full contract size',
			corrupt: (rows) => {
				rows[0].result.fullRequiredCaseCount = 53;
				return rows;
			},
		},
		{
			name: 'missing case',
			corrupt: (rows) => {
				rows[0].result.cases.pop();
				return rows;
			},
		},
		{
			name: 'duplicate name with correct count',
			corrupt: (rows) => {
				rows[0].result.cases[1].name = rows[0].result.cases[0].name;
				return rows;
			},
		},
		{
			name: 'unexpected name with correct count',
			corrupt: (rows) => {
				rows[0].result.cases[1].name = 'not required';
				return rows;
			},
		},
		{
			name: 'case from another family',
			corrupt: (rows) => {
				rows[0].result.cases[0].name =
					'ready version switch replaces and terminates the previous worker';
				return rows;
			},
		},
		{
			name: 'failed case hidden by passing summary',
			corrupt: (rows) => {
				rows[0].result.cases[0].status = 'failed';
				return rows;
			},
		},
		{
			name: 'invalid fixture hidden by passing summary',
			corrupt: (rows) => {
				rows[0].result.cases[0].status = 'invalid-fixture';
				return rows;
			},
		},
		{
			name: 'misreported passed count',
			corrupt: (rows) => {
				rows[0].result.summary.passed--;
				return rows;
			},
		},
		{
			name: 'reported failure',
			corrupt: (rows) => {
				rows[0].result.summary.failed = 1;
				return rows;
			},
		},
		{
			name: 'reported invalid fixture',
			corrupt: (rows) => {
				rows[0].result.summary.invalidFixture = 1;
				return rows;
			},
		},
	])('rejects $name without accepting a smaller subset', ({ corrupt }) => {
		// Arrange
		const sut = validateReviewResults;
		const input = corrupt(completedFamilies());
		// Act / Assert
		expect(() => sut(input)).toThrow(Error);
	});
});
