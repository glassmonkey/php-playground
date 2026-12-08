// Required named cases, fixed independently of any selected or returned subset.
export const requiredReviewFamilies = Object.freeze({
	imports: [
		'grouped import mixed-class PHP7.4',
		'grouped import second-function PHP7.4',
		'grouped import cursor-middle PHP7.4',
		'grouped import explicit request cursor-middle PHP7.4',
		'grouped import mixed-class PHP8.5',
		'grouped import second-function PHP8.5',
		'grouped import cursor-middle PHP8.5',
		'grouped import explicit request cursor-middle PHP8.5',
	],
	'middle-context': [
		'editor middle line comment',
		'editor middle multiline comment',
		'editor middle single quoted string',
		'editor middle multiline string',
		'editor middle HTML',
		'editor middle heredoc PHP5.6',
		'editor middle heredoc PHP7.2',
		'editor middle heredoc PHP7.3',
		'editor middle heredoc PHP8.5',
		'editor middle nowdoc',
		'editor middle PHP-looking heredoc',
		'editor middle code after opaque body',
		'editor middle indented closing PHP7.3',
		'editor middle indented closing PHP7.2 rejected',
	],
	'lexical-controls': [
		'editor lexical backtick original',
		'editor lexical backtick unused PHP7.4',
		'editor lexical backtick unused PHP8.5',
		'editor lexical escaped backtick',
		'editor lexical multiline backtick',
		'editor lexical code after backtick',
		'editor lexical pre8 attribute comment PHP5.6',
		'editor lexical pre8 attribute comment PHP7.4',
		'editor lexical attribute quoted argument',
		'editor lexical attribute nested array quoted argument',
		'editor lexical attribute comment',
	],
	'widget-controls': ['editor widget preserves one automatic interaction'],
	'opaque-context': [
		'editor opaque attribute accept PHP8.0',
		'editor opaque attribute accept PHP8.5',
	],
	lifecycle: [
		'lifecycle off during held initialize',
		'lifecycle version during held initialize',
		'lifecycle Worker error disposes and toggle reconnects',
		'lifecycle 7.4 to 8.5 to 7.4 creates fresh workers',
	],
	semantics: [
		'semantic visible docs identify unique user function',
		'semantic visible docs identify same-name user function',
		'semantic visible docs identify global builtin function',
		'semantic selected function executes global builtin',
		'semantic selected function executes namespace user',
	],
	cancellation: [
		'cancelled resolve initial refocus preserves global import',
		'cancelled resolve resolve-only refocus preserves global import',
	],
	DateTime: [
		'namespaced DateTime acceptance applies import and executes global class',
	],
	Widget: [
		'namespaced project class acceptance imports the selected symbol once',
	],
	startup: [
		'cold download beyond 15 seconds becomes ready without toggling',
		'ac=0 starts without any PHPantom fetch or worker',
		'off during pending load creates no stale PHP 8.5 worker',
		'version during pending load creates no stale PHP 8.5 worker',
		'ready version switch replaces and terminates the previous worker',
	],
});

export function validateReviewResults(records) {
	const groups = new Set();
	const cases = new Set();
	const required = Object.values(requiredReviewFamilies).flat();
	for (const record of records) {
		const expected = requiredReviewFamilies[record.selection];
		if (!expected || groups.has(record.selection))
			throw new Error('Unexpected or duplicate review family');
		groups.add(record.selection);
		const result = record.result;
		if (
			record.exitCode !== 0 ||
			record.deadlineReached ||
			result?.selection !== record.selection ||
			result.fullRequiredCaseCount !== required.length ||
			result.summary?.passed !== expected.length ||
			result.summary.failed !== 0 ||
			result.summary.invalidFixture !== 0 ||
			result.cases?.length !== expected.length
		)
			throw new Error(
				'Review family did not complete its required cases'
			);
		for (const item of result.cases) {
			if (
				item.status !== 'passed' ||
				!expected.includes(item.name) ||
				cases.has(item.name)
			)
				throw new Error(
					'Missing, unexpected, duplicate or unsuccessful review case'
				);
			cases.add(item.name);
		}
	}
	if (
		groups.size !== Object.keys(requiredReviewFamilies).length ||
		cases.size !== required.length
	)
		throw new Error('Required review coverage is incomplete');
	return { passed: required.length, failed: 0, invalidFixture: 0 };
}
