import { describe, expect, it } from 'vitest';
import { Report, labelFor } from './report.js';

describe('labelFor', () => {
	it('joins the label columns a person would recognise, trimmed to fit', () => {
		const entry = { label: ['title', 'name'], key: ['id'] };
		expect(labelFor(entry, { id: 'x', title: 'Registrar', name: 'Office' })).toBe(
			'"Registrar / Office"'
		);
		expect(labelFor(entry, { id: 'x', title: 'a'.repeat(40) })).toBe(`"${'a'.repeat(31)}…"`);
	});

	it('falls back to the key, then the id, when there is nothing descriptive', () => {
		expect(
			labelFor(
				{ label: [], key: ['roleid', 'profileid'] },
				{ roleid: '12345678abc', profileid: 'abcdefgh123' }
			)
		).toBe('12345678/abcdefgh');
		expect(labelFor({ label: [], key: [] }, { id: '0123456789' })).toBe('01234567');
		expect(labelFor({ label: [], key: [] }, {})).toBe('<row>');
	});
});

describe('Report', () => {
	it('says there is nothing to do when there is nothing to do', () => {
		const report = new Report({ source: 'backup', target: 'local' });
		report.addMissing('roles', []);
		expect(report.empty).toBe(true);
		expect(report.render()).toContain('Nothing to do');
	});

	it('lists missing rows, summarising past six, and counts them for the limit', () => {
		const report = new Report({ source: 'backup', target: 'local' });
		report.addMissing('roles', ['"a"', '"b"', '"c"', '"d"', '"e"', '"f"', '"g"', '"h"']);
		report.addMissing('teams', ['"t"']);
		expect(report.insertCount).toBe(9);
		expect(report.empty).toBe(false);
		const text = report.render();
		expect(text).toMatch(
			/MISSING ROWS\n {2}roles {9} {3}8 {3}"a", "b", "c", "d", "e", "f", and 2 more/
		);
		expect(text).not.toContain('Nothing to do');
	});

	it('keeps repairs, diverged rows and warnings in their own sections', () => {
		const report = new Report({ source: 'backup', target: 'local' });
		report.addArrayRepair('processes', 'comments', 2, 3);
		report.addScalarRepair('processes', 'accountable', 1);
		report.addDiverged('roles', ['"r"']);
		report.warn('careful');
		const sections = report
			.render()
			.split('\n')
			.filter((line) => /^[A-Z]/.test(line));
		expect(sections).toEqual([
			'ARRAY REPAIRS',
			'SCALAR REPAIRS',
			'DIVERGED (present in both, NOT touched)',
			'WARNINGS'
		]);
		// Diverged rows are reported, never repaired, so they don't make a restore non-empty.
		const onlyDiverged = new Report({ source: 's', target: 't' });
		onlyDiverged.addDiverged('roles', ['"r"']);
		expect(onlyDiverged.empty).toBe(true);
	});
});
