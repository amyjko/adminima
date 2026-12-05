import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import Organization, {
	type ChangeRow,
	type HowRow,
	type OrganizationRow,
	type ProcessRow,
	type TeamRow
} from './Organization';
import type Database from './Database';

/**
 * Which mutations tell this page's listeners to refresh, without a database.
 *
 * notify is local: it's how the page that made a change refreshes before realtime catches up. It
 * must fire when a write succeeds, for the org the row is in, and only then: a refresh after a
 * failure reloads nothing new and hides that anything went wrong.
 */

const ORG = 'org-1';

/**
 * A client whose every query resolves to `result`. Each builder method returns the builder, and
 * awaiting it gives the result, which is all these methods do with a query.
 */
function stub(
	result: { data?: unknown; error: { message: string } | null },
	/** What RPCs return, when it differs from the queries. */
	rpc: typeof result = result
) {
	const resolved = { data: result.data ?? null, error: result.error };
	const called = { data: rpc.data ?? null, error: rpc.error };
	const builder: Record<string, unknown> = {};
	for (const method of ['from', 'select', 'insert', 'update', 'delete', 'eq', 'in', 'single'])
		builder[method] = () => builder;
	builder.then = (resolve: (value: unknown) => void) => resolve(resolved);
	const channel: Record<string, unknown> = {};
	channel.on = () => channel;
	channel.subscribe = () => channel;
	return {
		...builder,
		rpc: async () => called,
		channel: () => channel,
		removeChannel: () => {}
	} as unknown as SupabaseClient<Database>;
}

/** An Organization over that client, and how many times it has told the org's listeners. */
function listening(result: Parameters<typeof stub>[0]) {
	const db = new Organization(stub(result));
	const count = { [ORG]: 0, other: 0 };
	db.listen({ id: ORG } as OrganizationRow, () => count[ORG]++);
	db.listen({ id: 'other' } as OrganizationRow, () => count.other++);
	return { db, count };
}

const process = {
	id: 'p',
	orgid: ORG,
	short: [],
	repeat: [{ type: 'monthly-date', day: 1 }]
} as unknown as ProcessRow;
const how = {
	id: 'h',
	orgid: ORG,
	responsible: ['r'],
	consulted: [],
	informed: []
} as unknown as HowRow;
const team = { id: 'team-1', orgid: ORG, name: 'T' } as unknown as TeamRow;
const period = { type: 'weekly', weeks: 1, day: 1 } as const;

const mutations: [string, (db: Organization) => Promise<unknown>][] = [
	['updateProcessShortName', (db) => db.updateProcessShortName(process, 'short')],
	['addProcessPeriod', (db) => db.addProcessPeriod(process, period)],
	['updateProcessPeriod', (db) => db.updateProcessPeriod(process, period, 0)],
	['removeProcessPeriod', (db) => db.removeProcessPeriod(process, 0)],
	['createHow', (db) => db.createHow(process, 'org')],
	['updateHowText', (db) => db.updateHowText(how, 'text')],
	['updateHowVisibility', (db) => db.updateHowVisibility(how, 'admin')],
	['updateHowDone', (db) => db.updateHowDone(how, 'yes')],
	['addHowRCI', (db) => db.addHowRCI(how, 'new-role', 'consulted')],
	['removeHowRCI', (db) => db.removeHowRCI(how, 'r', 'responsible')],
	['deleteTeam', (db) => db.deleteTeam(team)],
	['deleteRole', (db) => db.deleteRole(ORG, 'r')]
];

describe.each(mutations)('%s', (_name, run) => {
	it("tells the row's org to refresh once when it succeeds", async () => {
		const { db, count } = listening({ data: { id: 'new' }, error: null });
		await run(db);
		expect(count).toEqual({ [ORG]: 1, other: 0 });
	});

	it('does not when it fails', async () => {
		const { db, count } = listening({ error: { message: 'denied' } });
		await run(db);
		expect(count[ORG]).toBe(0);
	});
});

describe('updateOrgName', () => {
	it('passes on an error from recording the comment', async () => {
		// The rename lands; only recording it fails, which used to be thrown away.
		const db = new Organization(stub({ error: null }, { error: { message: 'comment refused' } }));
		const result = await db.updateOrgName({ id: ORG, name: 'Old' } as OrganizationRow, 'New', 'me');
		expect(result.error?.message).toBe('comment refused');
	});
});

describe('updateChangeStatus', () => {
	const change = { id: 'c', orgid: ORG, status: 'triage' } as unknown as ChangeRow;

	/** An Organization whose status update returns `rows`, and whether it tried to comment. */
	function updating(rows: unknown[]) {
		const client = stub({ data: rows, error: null });
		const commented = { count: 0 };
		(client as unknown as { rpc: () => unknown }).rpc = async () => {
			commented.count++;
			return { data: null, error: null };
		};
		return { db: new Organization(client), commented };
	}

	it('records the change when the update lands', async () => {
		const { db, commented } = updating([{ id: 'c' }]);
		expect((await db.updateChangeStatus(change, 'active', 'me')).error).toBeNull();
		expect(commented.count).toBe(1);
	});

	// Row level security filters an update the caller may not make, so it matches no rows
	// rather than failing. That has to be reported, and not recorded as if it happened.
	it('refuses, without commenting, when the update matches no rows', async () => {
		const { db, commented } = updating([]);
		const result = await db.updateChangeStatus(change, 'active', 'me');
		expect(result.error?.message).toEqual(expect.any(String));
		expect(commented.count).toBe(0);
	});
});
