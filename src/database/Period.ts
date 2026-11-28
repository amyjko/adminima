import { addDays, addWeeks, format, getDay, getDaysInMonth, getWeek, startOfDay } from 'date-fns';
import type { ProcessRow } from './Organization';

/** e.g., Every March 1st. Month 1-12, date 1-31 */
export type AnnualDate = { type: 'annually-date'; month: number; date: number };
/** e.g., Every 13th week on Monday. Week 1-52, day 1-7, starting Monday. */
export type AnnuallyWeek = { type: 'annually-week'; week: number; day: number };
/** e.g., Every 1st of the month. Day 1-31 */
export type MonthlyDate = { type: 'monthly-date'; day: number };
/** e.g., The 2nd Monday of each month. Week 1-5, day: 1-7, Monday = 1 */
export type MonthlyWeekday = { type: 'monthly-weekday'; week: number; day: number };
/** e.g., Every 2 weeks on Monday, from the first week of the calendar year. Weeks 1+, day: 1-7, Monday = 1  */
export type Weekly = { type: 'weekly'; weeks: number; day: number };
/** One of the above types of periods */
type Period = AnnualDate | AnnuallyWeek | MonthlyDate | MonthlyWeekday | Weekly;

/** The given day of a month, or the month's last day if it's shorter. Month is 0-11 and may overflow. */
function clampedDate(year: number, month: number, day: number): Date {
	const last = getDaysInMonth(new Date(year, month, 1));
	return new Date(year, month, Math.min(Math.max(1, day), last));
}

/** Our day numbering (Monday = 1 … Sunday = 7) as JavaScript's (Sunday = 0 … Saturday = 6). */
function jsDay(day: number): number {
	return ((Math.round(day) % 7) + 7) % 7;
}

/** The first date on or after `from` that falls on the given weekday. */
function nextWeekday(from: Date, day: number): Date {
	return addDays(from, (jsDay(day) - getDay(from) + 7) % 7);
}

/** The nth weekday of a month, or the last one when the month has fewer than n. */
function nthWeekday(year: number, month: number, week: number, day: number): Date {
	const first = nextWeekday(new Date(year, month, 1), day);
	const nth = addWeeks(first, Math.max(1, Math.round(week)) - 1);
	return nth.getMonth() === first.getMonth() ? nth : addWeeks(nth, -1);
}

/** The first date of the given weekday in the year, then every `weeks` weeks after that. */
function weeklyOnOrAfter(year: number, weeks: number, day: number, today: Date): Date {
	let next = nextWeekday(new Date(year, 0, 1), day);
	while (next.getTime() < today.getTime()) next = addWeeks(next, weeks);
	return next;
}

/**
 * Given a timestamp and a period, find the next date in the period. Dates are whole days: an
 * occurrence today counts as next, whatever the time, and the result is always a local midnight.
 */
export function getNextPeriodDate(timestamp: number, period: Period): Date {
	const today = startOfDay(new Date(timestamp));
	const year = today.getFullYear();
	const month = today.getMonth();
	switch (period.type) {
		case 'annually-date': {
			// This year's date, unless it has passed, in which case next year's.
			const thisYear = clampedDate(year, period.month - 1, period.date);
			return thisYear.getTime() >= today.getTime()
				? thisYear
				: clampedDate(year + 1, period.month - 1, period.date);
		}
		case 'annually-week': {
			// Step through days until we find the desired week and day. Not every year has a 53rd
			// week, so look a few years ahead, and give up rather than loop forever on bad input.
			const week = Math.min(Math.max(1, Math.round(period.week)), 53);
			let next = nextWeekday(today, period.day);
			for (let i = 0; i < 52 * 8; i++) {
				if (getWeek(next, { weekStartsOn: 1 }) === week) return next;
				next = addWeeks(next, 1);
			}
			return today;
		}
		case 'monthly-date': {
			// This month's date, unless it has passed, in which case next month's.
			const thisMonth = clampedDate(year, month, period.day);
			return thisMonth.getTime() >= today.getTime()
				? thisMonth
				: clampedDate(year, month + 1, period.day);
		}
		case 'monthly-weekday': {
			const thisMonth = nthWeekday(year, month, period.week, period.day);
			return thisMonth.getTime() >= today.getTime()
				? thisMonth
				: nthWeekday(year, month + 1, period.week, period.day);
		}
		case 'weekly': {
			const weeks = Math.max(1, Math.round(period.weeks));
			// The cadence restarts with each calendar year, so the next one is either later this
			// year or the first of next year, whichever comes first.
			return [
				weeklyOnOrAfter(year, weeks, period.day, today),
				weeklyOnOrAfter(year + 1, weeks, period.day, today)
			].toSorted((a, b) => a.getTime() - b.getTime())[0];
		}
	}
}

/** When a process is next due, as a timestamp, or undefined if it doesn't repeat. */
function nextTime(process: ProcessRow, now: number): number | undefined {
	if (process.repeat.length === 0) return undefined;
	return Math.min(...process.repeat.map((period) => getNextPeriodDate(now, period).getTime()));
}

/** Repeating processes soonest first, then the rest, each group by title. */
export function sortProcessesByNextDate(processes: ProcessRow[]): ProcessRow[] {
	const now = Date.now();
	const next = new Map(processes.map((process) => [process, nextTime(process, now)]));
	return processes.toSorted((a, b) => {
		const aNext = next.get(a);
		const bNext = next.get(b);
		if (aNext === undefined && bNext === undefined) return a.title.localeCompare(b.title);
		if (aNext === undefined) return 1;
		if (bNext === undefined) return -1;
		return aNext - bNext || a.title.localeCompare(b.title);
	});
}

export function getNextProcessDate(process: ProcessRow): Date | undefined {
	const next = nextTime(process, Date.now());
	return next === undefined ? undefined : new Date(next);
}

export function formatNextDate(date: Date) {
	return format(date, 'MMMM dd, yyy');
}

export type { Period as default };
