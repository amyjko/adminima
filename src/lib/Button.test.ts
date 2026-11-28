import { describe, expect, it } from 'vitest';
import { namedByContent } from './Button.svelte';

describe('namedByContent', () => {
	it.each(['Log out', 'Send code …', 'Remove', 'create', '× Delete this role', 'Créer', 'Export…'])(
		'%j shows words, so it is named by them',
		(text) => expect(namedByContent(text)).toBe(true)
	);

	it.each([
		'×',
		'✓',
		'✎',
		'⏶',
		'+',
		'•',
		'@',
		'↺',
		'🔍',
		'▾',
		'</>',
		'B',
		'I',
		'h1',
		'1.',
		'',
		'  '
	])('%j shows only a symbol, so its tip names it', (text) =>
		expect(namedByContent(text)).toBe(false)
	);
});
