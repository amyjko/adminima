import { describe, expect, it, test } from 'vitest';
import type Period from './Period';
import {
	formatNextDate,
	getNextPeriodDate,
	getNextProcessDate,
	sortProcessesByNextDate
} from './Period';
import type { ProcessRow } from './Organization';

/** A local date, readable in test names. Month is 1-12. */
function d(year: number, month: number, day: number, hour = 0) {
	return new Date(year, month - 1, day, hour);
}

function show(date: Date) {
	return date.toDateString() + (date.getHours() > 0 ? ` ${date.getHours()}:00` : '');
}

function describePeriod(period: Period) {
	return Object.entries(period)
		.map(([key, value]) => `${key}=${value}`)
		.join(' ');
}

function check(cases: [Date, Period, Date][]) {
	test.each(
		cases.map(([now, period, expected]) => [
			show(now),
			describePeriod(period),
			show(expected),
			now,
			period,
			expected
		])
	)('from %s, %s is %s', (_n, _p, _e, now, period, expected) => {
		expect(show(getNextPeriodDate(now.getTime(), period))).toBe(show(expected));
	});
}

describe('annually-date', () => {
	check([
		[d(2024, 1, 1), { type: 'annually-date', month: 1, date: 5 }, d(2024, 1, 5)],
		[d(2024, 1, 6), { type: 'annually-date', month: 1, date: 5 }, d(2025, 1, 5)],
		// Today counts, whatever the time.
		[d(2024, 1, 5, 15), { type: 'annually-date', month: 1, date: 5 }, d(2024, 1, 5)],
		// February 29th falls on the 28th in years without one, rather than rolling into March.
		[d(2025, 1, 1), { type: 'annually-date', month: 2, date: 29 }, d(2025, 2, 28)],
		[d(2024, 1, 1), { type: 'annually-date', month: 2, date: 29 }, d(2024, 2, 29)]
	]);
});

describe('annually-week', () => {
	check([
		[d(2024, 1, 1), { type: 'annually-week', week: 3, day: 2 }, d(2024, 1, 16)],
		[d(2024, 1, 17), { type: 'annually-week', week: 3, day: 2 }, d(2025, 1, 14)],
		// The time of day doesn't leak into the result.
		[d(2024, 1, 16, 12), { type: 'annually-week', week: 3, day: 2 }, d(2024, 1, 16)]
	]);

	it('does not loop forever on a week or day out of range', () => {
		for (const period of [
			{ type: 'annually-week', week: 0, day: 2 },
			{ type: 'annually-week', week: 60, day: 2 },
			{ type: 'annually-week', week: 3, day: 0 },
			{ type: 'annually-week', week: 3, day: 9 }
		] satisfies Period[])
			expect(getNextPeriodDate(d(2024, 1, 1).getTime(), period)).toBeInstanceOf(Date);
	});
});

describe('monthly-date', () => {
	check([
		[d(2024, 1, 1), { type: 'monthly-date', day: 15 }, d(2024, 1, 15)],
		[d(2024, 2, 16), { type: 'monthly-date', day: 15 }, d(2024, 3, 15)],
		[d(2024, 1, 15, 18), { type: 'monthly-date', day: 15 }, d(2024, 1, 15)],
		// Short months use their last day rather than rolling into the next month.
		[d(2024, 4, 10), { type: 'monthly-date', day: 31 }, d(2024, 4, 30)],
		[d(2023, 1, 31, 1), { type: 'monthly-date', day: 30 }, d(2023, 2, 28)]
	]);
});

describe('monthly-weekday', () => {
	check([
		[d(2024, 1, 1), { type: 'monthly-weekday', week: 3, day: 3 }, d(2024, 1, 17)],
		[d(2024, 1, 18), { type: 'monthly-weekday', week: 3, day: 3 }, d(2024, 2, 21)],
		// The 1st of the month falling after the weekday must not step back into the prior month.
		[d(2024, 2, 1), { type: 'monthly-weekday', week: 2, day: 1 }, d(2024, 2, 12)],
		[d(2024, 2, 1, 12), { type: 'monthly-weekday', week: 1, day: 1 }, d(2024, 2, 5)],
		[d(2024, 1, 20), { type: 'monthly-weekday', week: 1, day: 7 }, d(2024, 2, 4)],
		// Rolling into next month finds next month's weekday, not one before it.
		[d(2023, 12, 20), { type: 'monthly-weekday', week: 1, day: 3 }, d(2024, 1, 3)],
		// Today counts after midnight too.
		[d(2024, 1, 17, 12), { type: 'monthly-weekday', week: 3, day: 3 }, d(2024, 1, 17)],
		// A 5th weekday that doesn't exist is the month's last one.
		[d(2024, 2, 1), { type: 'monthly-weekday', week: 5, day: 1 }, d(2024, 2, 26)]
	]);
});

describe('weekly', () => {
	check([
		[d(2024, 1, 1), { type: 'weekly', weeks: 1, day: 7 }, d(2024, 1, 7)],
		[d(2024, 1, 8), { type: 'weekly', weeks: 1, day: 7 }, d(2024, 1, 14)],
		// The year's first occurrence counts.
		[d(2024, 1, 1), { type: 'weekly', weeks: 2, day: 3 }, d(2024, 1, 3)],
		[d(2024, 1, 4), { type: 'weekly', weeks: 2, day: 3 }, d(2024, 1, 17)],
		[d(2024, 1, 7, 9), { type: 'weekly', weeks: 1, day: 7 }, d(2024, 1, 7)],
		// The cadence restarts with the calendar year.
		[d(2024, 12, 30), { type: 'weekly', weeks: 4, day: 3 }, d(2025, 1, 1)]
	]);

	it('does not loop forever on a cadence of zero or less', () => {
		for (const weeks of [0, -1])
			expect(
				getNextPeriodDate(d(2024, 3, 1).getTime(), { type: 'weekly', weeks, day: 1 })
			).toBeInstanceOf(Date);
	});
});

function process(title: string, repeat: Period[]): ProcessRow {
	return { title, repeat } as unknown as ProcessRow;
}

describe('sortProcessesByNextDate', () => {
	it('orders repeating processes by their soonest next date', () => {
		const now = new Date();
		const inDays = (n: number): Period => ({
			type: 'annually-date',
			month: new Date(now.getFullYear(), now.getMonth(), now.getDate() + n).getMonth() + 1,
			date: new Date(now.getFullYear(), now.getMonth(), now.getDate() + n).getDate()
		});
		const sorted = sortProcessesByNextDate([
			process('Later', [inDays(20)]),
			process('Soonest of two', [inDays(40), inDays(2)]),
			process('Never', []),
			process('Soon', [inDays(5)])
		]);
		expect(sorted.map((p) => p.title)).toEqual(['Soonest of two', 'Soon', 'Later', 'Never']);
	});

	it('orders non-repeating processes by title, after the repeating ones', () => {
		const sorted = sortProcessesByNextDate([
			process('b', []),
			process('a', []),
			process('r', [{ type: 'weekly', weeks: 1, day: 1 }])
		]);
		expect(sorted.map((p) => p.title)).toEqual(['r', 'a', 'b']);
	});
});

describe('getNextProcessDate', () => {
	it('is the soonest of its periods', () => {
		const tomorrow = new Date();
		tomorrow.setDate(tomorrow.getDate() + 1);
		const next = getNextProcessDate(
			process('p', [
				{ type: 'monthly-date', day: tomorrow.getDate() },
				{ type: 'annually-date', month: tomorrow.getMonth() + 1, date: tomorrow.getDate() }
			])
		);
		expect(next?.toDateString()).toBe(tomorrow.toDateString());
	});

	it('is undefined without periods', () => {
		expect(getNextProcessDate(process('p', []))).toBeUndefined();
	});
});

test('formatNextDate', () => {
	expect(formatNextDate(d(2024, 3, 5))).toBe('March 05, 2024');
});
