import { test, expect } from 'vitest';
import { parse } from './parser';
import { serialize } from './serializer';
import { corpus } from './testdata';
import Markup from './Markup';
import Bullets from './Bullets';
import Characters from './Text';

const Cases = corpus(2000);

test('serializing and reparsing preserves the tree', () => {
	const failures: string[] = [];
	for (const tree of Cases) {
		const source = serialize(tree);
		const reparsed = parse(source).toString();
		if (reparsed !== tree.toString())
			failures.push(
				`source:   ${JSON.stringify(source)}\nexpected: ${tree}\nactual:   ${reparsed}`
			);
	}
	expect(failures.slice(0, 5).join('\n\n')).toBe('');
});

test('serializing is idempotent', () => {
	const failures: string[] = [];
	for (const tree of Cases) {
		const once = serialize(tree);
		const twice = serialize(parse(once));
		if (once !== twice)
			failures.push(`once:  ${JSON.stringify(once)}\ntwice: ${JSON.stringify(twice)}`);
	}
	expect(failures.slice(0, 5).join('\n\n')).toBe('');
});

/**
 * Sources someone could actually have written, each of which once changed meaning after one save.
 * The corpus above builds trees; these start from text, which is how documents really arrive.
 */
test.each([
	['bold opening a heading with a space', '# * x*'],
	['bold opening a numbered item with a space', '1. * x*'],
	['bold opening a bullet with a space', '- * x*'],
	['bold opening a quote with a space', '"* x*"'],
	['a whitespace-only bold run mid-line', 'a * * b'],
	['a whitespace-only italic run mid-line', 'x_ _y'],
	['an empty bullet between two others', '- one\n- \n- two'],
	['an empty first bullet', '- \n- one'],
	['an empty last bullet', '- one\n- '],
	['a lone dash paragraph', 'before\n\n\\-\n\nafter'],
	['a comparison', 'a < b'],
	['a decimal at the start of a line', '1.5 apples'],
	['a version at the start of a line', '2.0 release'],
	['an empty numbered item', '1. one\n2.\n3. three']
])('%s survives a save: %j', (_name, source) => {
	const once = parse(source).toString();
	expect(parse(serialize(parse(source))).toString()).toBe(once);
});

test('a < without a closing > is text, not a reference', () => {
	expect(parse('a < b').toString()).toBe(parse('a \\< b').toString());
});

test('a decimal number opening a line is not a numbered list', () => {
	expect(parse('1.5 apples').blocks[0].constructor.name).toBe('Paragraph');
	expect(parse('1. apples').blocks[0].constructor.name).toBe('Numbered');
	expect(parse('1.apples').blocks[0].constructor.name).toBe('Numbered');
});

test('an empty bullet item, as the editor makes it, stays in its list', () => {
	const tree = new Markup([
		new Bullets([[new Characters('', 'one')], [], [new Characters('', 'two')]])
	]);
	expect(parse(serialize(tree)).toString()).toBe(tree.toString());
	const first = new Markup([new Bullets([[], [new Characters('', 'one')]])]);
	expect(parse(serialize(first)).toString()).toBe(first.toString());
});

test('a link someone forgot to close is still a link, as it always was', () => {
	const [paragraph] = parse('in the <Budget folder@https://example.com/folder. Next').blocks;
	expect(paragraph.toString()).toBe(
		'Paragraph[Text[in the ], Link[Budget folder@https://example.com/folder. Next]]'
	);
	// And saving closes it, so it stops depending on this.
	expect(serialize(parse('see <Budget@https://example.com'))).toBe(
		'see <Budget@https://example.com>'
	);
});

test('a price below something is text', () => {
	expect(parse('costs ~$80 (and <$40 elsewhere)').toString()).toBe(
		'Markup[Paragraph[Text[costs ~$80 (and <$40 elsewhere)]]]'
	);
});

test('a dash on its own between other blocks is a separator, not an empty list', () => {
	const kinds = parse('"First quote"\n-\n"Second quote"').blocks.map((b) => b.constructor.name);
	expect(kinds).toEqual(['Quote', 'Paragraph', 'Quote']);
});
