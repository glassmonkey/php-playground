import type * as Monaco from 'monaco-editor';

type Handler =
	Monaco.languages.OnTypeFormattingEditProvider['provideOnTypeFormattingEdits'];
type Route = { uri: string; provide: Handler };
type Bucket = {
	routes: Map<Monaco.editor.ITextModel, Route>;
	registration?: Monaco.IDisposable;
};

// Monaco selects one on-type provider per selector. Its public filter cannot
// distinguish URI authority/query/fragment, so those models must share a route.
const registries = new WeakMap<typeof Monaco.languages, Map<string, Bucket>>();

export function registerOnTypeFormatting(
	monaco: typeof Monaco,
	model: Monaco.editor.ITextModel,
	provide: Handler
): Monaco.IDisposable {
	let buckets = registries.get(monaco.languages);
	if (!buckets) {
		buckets = new Map();
		registries.set(monaco.languages, buckets);
	}
	const key = JSON.stringify([model.uri.scheme, model.uri.path]);
	let bucket = buckets.get(key);
	const created = !bucket;
	if (!bucket) {
		bucket = { routes: new Map() };
		buckets.set(key, bucket);
	}
	const routes = bucket.routes;
	const route = { uri: model.uri.toString(), provide };
	routes.set(model, route);
	if (created) {
		try {
			bucket.registration =
				monaco.languages.registerOnTypeFormattingEditProvider(
					{
						language: 'php',
						scheme: model.uri.scheme,
						// Escape glob syntax; the model path is a literal identity.
						pattern: model.uri.path.replace(
							/[*?[\]{}]/g,
							(character) => `[${character}]`
						),
					},
					{
						autoFormatTriggerCharacters: ['\n'],
						provideOnTypeFormattingEdits: async (
							requestedModel,
							position,
							ch,
							options,
							token
						) => {
							const owner = routes.get(requestedModel);
							if (
								!owner ||
								requestedModel.isDisposed() ||
								requestedModel.uri.toString() !== owner.uri
							)
								return [];
							const result = await owner.provide(
								requestedModel,
								position,
								ch,
								options,
								token
							);
							// A new engine can take ownership while an old response is pending.
							return routes.get(requestedModel) === owner
								? result
								: [];
						},
					}
				);
		} catch (error) {
			buckets.delete(key);
			throw error;
		}
	}
	return {
		dispose: () => {
			// Disposing a replaced engine must not remove its successor's route.
			if (routes.get(model) !== route) return;
			routes.delete(model);
			if (routes.size === 0) {
				buckets.delete(key);
				bucket.registration?.dispose();
			}
		},
	};
}
