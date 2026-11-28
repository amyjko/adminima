import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * The coalescing behavior of `refresh`, exercised without a browser or a database.
 *
 * Unchecking a task with many subtasks fires one mutation per subtask, so without coalescing each
 * would trigger its own full reload.
 */

let invalidateCalls = 0;
let resolveInvalidate: (() => void) | null = null;
/** When set, the next reload fails instead of waiting to be resolved. */
let failNext = false;

vi.mock('$app/env', () => ({ browser: true }));
vi.mock('$app/navigation', () => ({
	refreshAll: () => {
		invalidateCalls++;
		if (failNext) {
			failNext = false;
			return Promise.reject(new Error('offline'));
		}
		return new Promise<void>((resolve) => {
			resolveInvalidate = resolve;
		});
	}
}));

const { refresh, mutate, errors } = await import('./errors.svelte');

beforeEach(() => {
	invalidateCalls = 0;
	resolveInvalidate = null;
	failNext = false;
	errors.splice(0);
});

describe('refresh coalescing', () => {
	it('collapses concurrent refreshes into one reload, plus one catch-up', async () => {
		// Ten mutations land at once, as "uncheck all" does across a subtask tree.
		const all = Promise.all(Array.from({ length: 10 }, () => refresh()));

		// Only the first started a reload; the other nine are waiting on it.
		expect(invalidateCalls).toBe(1);

		// Finish it. Because others asked while it ran, exactly one more runs so that no caller
		// settles on data older than its own write.
		resolveInvalidate?.();
		await vi.waitFor(() => expect(invalidateCalls).toBe(2));

		resolveInvalidate?.();
		await all;

		// Ten callers, two reloads — not ten.
		expect(invalidateCalls).toBe(2);
	});

	it('starts a fresh reload once the previous one has settled', async () => {
		const first = refresh();
		expect(invalidateCalls).toBe(1);
		resolveInvalidate?.();
		await first;

		const second = refresh();
		expect(invalidateCalls).toBe(2);
		resolveInvalidate?.();
		await second;
	});
});

describe('mutate', () => {
	const failure = {
		message: 'denied',
		details: '',
		hint: '',
		code: '42501',
		name: 'PostgrestError'
	};

	it('reloads after a mutation succeeds', async () => {
		const done = mutate(Promise.resolve({ data: 1, error: null }), 'Nope');
		await vi.waitFor(() => expect(invalidateCalls).toBe(1));
		resolveInvalidate?.();
		expect(await done).toEqual({ data: 1, error: null });
		expect(errors).toEqual([]);
	});

	it('reports a failed mutation and does not reload', async () => {
		const result = await mutate(Promise.resolve({ data: null, error: failure as never }), 'Nope');
		expect(result.error).toBe(failure);
		expect(errors.map((e) => e.message)).toEqual(['Nope']);
		expect(invalidateCalls).toBe(0);
	});

	it('does not reload when the caller is navigating away', async () => {
		await mutate(Promise.resolve({ data: 1, error: null }), 'Nope', { refresh: false });
		expect(invalidateCalls).toBe(0);
	});

	it('still reports success when only the reload fails, and says the view may be stale', async () => {
		failNext = true;
		const result = await mutate(Promise.resolve({ data: 1, error: null }), 'Nope');
		expect(result).toEqual({ data: 1, error: null });
		expect(errors).toHaveLength(1);
		expect(errors[0].message).toMatch(/saved/i);
	});
});
