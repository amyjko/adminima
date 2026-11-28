import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { v4 as uuid } from 'uuid';
import {
	admin,
	anonClient,
	cleanup,
	createInvite,
	createPerson,
	createTestOrg,
	expectNoError,
	joinOrg,
	readRow,
	trackOrg,
	type TestOrg,
	type TestPerson
} from './harness';

/**
 * The branches of the visibility and editing rules that the per-table files don't reach: the
 * `admin` and `roles` visibility levels, each way a member earns the right to edit a process, and
 * the anonymous and outsider sides of admin-only writes.
 */

let org: TestOrg;
/** A second member who holds no roles at all. */
let bystander: TestPerson;

let roleA: string;
let roleB: string;
let roleC: string;

async function insert<T extends 'roles' | 'processes' | 'hows' | 'suggestions'>(
	table: T,
	row: Record<string, unknown>
): Promise<string> {
	const { data, error } = await admin
		.from(table)
		.insert(row as never)
		.select('id')
		.single();
	expectNoError(error, `insert ${table}`);
	return (data as { id: string }).id;
}

async function assign(roleid: string, profileid: string) {
	expectNoError(
		(await admin.from('assignments').insert({ orgid: org.id, roleid, profileid })).error,
		'assign'
	);
}

beforeAll(async () => {
	org = await createTestOrg('Permissions');
	bystander = await createPerson('bystander');
	bystander.profileid = await joinOrg(org, bystander, 'Bystander');

	roleA = await insert('roles', { orgid: org.id, title: 'A' });
	roleB = await insert('roles', { orgid: org.id, title: 'B' });
	roleC = await insert('roles', { orgid: org.id, title: 'C' });
	// The member holds two roles, which is the case scalar subqueries used to break on.
	await assign(roleA, org.member.profileid);
	await assign(roleC, org.member.profileid);
});

afterAll(cleanup);

async function visibleIds(person: TestPerson, table: 'hows' | 'suggestions', ids: string[]) {
	const { data, error } = await person.client.from(table).select('id').in('id', ids);
	expectNoError(error, `read ${table}`);
	return (data ?? []).map((r) => r.id).sort();
}

describe.each(['hows', 'suggestions'] as const)('%s visibility levels', (table) => {
	let adminOnly: string;
	let roleCOnly: string;
	let roleBOnly: string;

	beforeAll(async () => {
		const processid = await insert('processes', { orgid: org.id, title: `For ${table}` });
		const base =
			table === 'hows'
				? { orgid: org.id, processid, what: 'x' }
				: { orgid: org.id, who: org.admin.id, what: 'x' };
		adminOnly = await insert(table, { ...base, visibility: 'admin' });
		roleCOnly = await insert(table, { ...base, visibility: 'roles', authorized: [roleC] });
		roleBOnly = await insert(table, { ...base, visibility: 'roles', authorized: [roleB] });
	});

	it('admin-only rows are visible to admins and hidden from members', async () => {
		expect(await visibleIds(org.admin, table, [adminOnly])).toEqual([adminOnly]);
		expect(await visibleIds(org.member, table, [adminOnly])).toEqual([]);
	});

	it('role-restricted rows are visible to a holder of one of several roles', async () => {
		expect(await visibleIds(org.member, table, [roleCOnly])).toEqual([roleCOnly]);
	});

	it('role-restricted rows are hidden from members without the role', async () => {
		expect(await visibleIds(org.member, table, [roleBOnly])).toEqual([]);
		expect(await visibleIds(bystander, table, [roleCOnly, roleBOnly])).toEqual([]);
	});

	it('nothing restricted is visible to outsiders or signed-out visitors', async () => {
		const all = [adminOnly, roleCOnly, roleBOnly];
		expect(await visibleIds(org.outsider, table, all)).toEqual([]);
		const { data } = await anonClient().from(table).select('id').in('id', all);
		expect(data ?? []).toEqual([]);
	});
});

describe('who may edit a process and its steps', () => {
	/** Make a process with one step, and return both ids. */
	async function processWithStep(accountable: string | null, responsible: string[] = []) {
		const processid = await insert('processes', {
			orgid: org.id,
			title: 'Original',
			accountable
		});
		const howid = await insert('hows', {
			orgid: org.id,
			processid,
			what: 'Original',
			visibility: 'org',
			responsible
		});
		return { processid, howid };
	}

	async function tryEdit(person: TestPerson, ids: { processid: string; howid: string }) {
		await person.client.from('processes').update({ title: 'Edited' }).eq('id', ids.processid);
		await person.client.from('hows').update({ what: 'Edited' }).eq('id', ids.howid);
		return {
			process: (await readRow('processes', ids.processid))?.title,
			how: (await readRow('hows', ids.howid))?.what
		};
	}

	it('any member may edit a process nobody is accountable for', async () => {
		expect(await tryEdit(bystander, await processWithStep(null))).toEqual({
			process: 'Edited',
			how: 'Edited'
		});
	});

	it('a holder of the accountable role may edit', async () => {
		expect(await tryEdit(org.member, await processWithStep(roleA))).toEqual({
			process: 'Edited',
			how: 'Edited'
		});
	});

	it('a holder of a role responsible for one of its steps may edit', async () => {
		expect(await tryEdit(org.member, await processWithStep(roleB, [roleC]))).toEqual({
			process: 'Edited',
			how: 'Edited'
		});
	});

	it('a member with none of those may not edit', async () => {
		expect(await tryEdit(bystander, await processWithStep(roleB, [roleC]))).toEqual({
			process: 'Original',
			how: 'Original'
		});
	});

	it('an outsider may not edit even an unowned process', async () => {
		expect(await tryEdit(org.outsider, await processWithStep(null))).toEqual({
			process: 'Original',
			how: 'Original'
		});
	});
});

describe('admin-only writes from outside', () => {
	beforeAll(async () => {
		// Public, so every row is readable and only the write policy can refuse.
		expectNoError(
			(await admin.from('orgs').update({ visibility: 'public' }).eq('id', org.id)).error,
			'make public'
		);
	});

	afterAll(async () => {
		await admin.from('orgs').update({ visibility: 'org' }).eq('id', org.id);
	});

	for (const who of ['outsider', 'anon'] as const) {
		const client = () => (who === 'anon' ? anonClient() : org.outsider.client);

		it(`${who}: cannot create, rename, or delete roles`, async () => {
			const title = `role-${uuid()}`;
			await client().from('roles').insert({ orgid: org.id, title });
			await client().from('roles').update({ title: 'Renamed' }).eq('id', roleB);
			await client().from('roles').delete().eq('id', roleB);
			const { data } = await admin.from('roles').select('id').eq('title', title);
			expect(data).toEqual([]);
			expect((await readRow('roles', roleB))?.title).toBe('B');
		});

		it(`${who}: cannot create, rename, or delete teams`, async () => {
			const teamid = (
				await admin.from('teams').insert({ orgid: org.id, name: 'Team' }).select('id').single()
			).data!.id;
			const name = `team-${uuid()}`;
			await client().from('teams').insert({ orgid: org.id, name });
			await client().from('teams').update({ name: 'Renamed' }).eq('id', teamid);
			await client().from('teams').delete().eq('id', teamid);
			const { data } = await admin.from('teams').select('id').eq('name', name);
			expect(data).toEqual([]);
			expect((await readRow('teams', teamid))?.name).toBe('Team');
		});

		it(`${who}: cannot assign or unassign people`, async () => {
			await client()
				.from('assignments')
				.insert({ orgid: org.id, roleid: roleB, profileid: bystander.profileid });
			await client().from('assignments').delete().eq('roleid', roleA);
			const { data: added } = await admin.from('assignments').select('*').eq('roleid', roleB);
			const { data: kept } = await admin.from('assignments').select('*').eq('roleid', roleA);
			expect(added).toEqual([]);
			expect(kept).toHaveLength(1);
		});
	}

	it('a member cannot assign people', async () => {
		await org.member.client
			.from('assignments')
			.insert({ orgid: org.id, roleid: roleB, profileid: org.member.profileid });
		const { data } = await admin.from('assignments').select('*').eq('roleid', roleB);
		expect(data).toEqual([]);
	});
});

describe('deleting an organization', () => {
	async function freshOrg(): Promise<string> {
		const { data } = await org.admin.db.createOrganization(
			`Doomed ${uuid()}`,
			'Admin',
			await createInvite(),
			org.admin.id,
			org.admin.email
		);
		if (typeof data !== 'string') throw new Error('createOrganization failed');
		trackOrg(data);
		return data;
	}

	it('members, outsiders, and signed-out visitors cannot delete it', async () => {
		await org.member.client.from('orgs').delete().eq('id', org.id);
		await org.outsider.client.from('orgs').delete().eq('id', org.id);
		await anonClient().from('orgs').delete().eq('id', org.id);
		expect(await readRow('orgs', org.id)).not.toBeNull();
	});

	it('its admin can delete it', async () => {
		const id = await freshOrg();
		expectNoError((await org.admin.client.from('orgs').delete().eq('id', id)).error, 'delete');
		expect(await readRow('orgs', id)).toBeNull();
	});
});
