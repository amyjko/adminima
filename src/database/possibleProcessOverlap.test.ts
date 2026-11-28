import { describe, expect, it } from 'vitest';
import getProcessDuplicates from './possibleProcessOverlap';
import type { ProcessRow } from './Organization';

function process(title: string): ProcessRow {
	return { id: title, title } as unknown as ProcessRow;
}

function groups(titles: string[]) {
	return getProcessDuplicates(titles.map(process)).map((group) => ({
		words: group.words,
		titles: [...group.processes].map((p) => p.title).sort()
	}));
}

describe('getProcessDuplicates', () => {
	it('groups processes whose titles share most of their words', () => {
		expect(
			groups(['Review annual budget report', 'Annual budget report review', 'Hire staff'])
		).toEqual([
			{
				words: ['annual', 'budget', 'report', 'review'],
				titles: ['Annual budget report review', 'Review annual budget report']
			}
		]);
	});

	it('ignores titles that share too few words', () => {
		expect(groups(['Order office supplies', 'Order lunch for staff'])).toEqual([]);
	});

	it('ignores case, punctuation, short words, and repeats', () => {
		expect(groups(['Plan: the SPRING retreat, retreat!', 'plan spring retreat'])).toEqual([
			{
				words: ['plan', 'retreat', 'spring'],
				titles: ['Plan: the SPRING retreat, retreat!', 'plan spring retreat']
			}
		]);
	});

	it('keeps every process in a group, not just the later of each pair', () => {
		const [group] = groups([
			'alpha bravo charlie xray yankee',
			'alpha bravo charlie whiskey',
			'alpha bravo charlie whiskey papa',
			'alpha bravo charlie kilo'
		]).filter((g) => g.words.join(',') === 'alpha,bravo,charlie');
		expect(group.titles).toEqual([
			'alpha bravo charlie kilo',
			'alpha bravo charlie whiskey',
			'alpha bravo charlie whiskey papa',
			'alpha bravo charlie xray yankee'
		]);
	});

	it('splits accented words whole', () => {
		expect(groups(['Réunion équipe hebdomadaire', 'Hebdomadaire réunion équipe'])).toEqual([
			{
				words: ['hebdomadaire', 'réunion', 'équipe'],
				titles: ['Hebdomadaire réunion équipe', 'Réunion équipe hebdomadaire']
			}
		]);
	});

	it('finds nothing in an empty list', () => {
		expect(groups([])).toEqual([]);
	});
});
