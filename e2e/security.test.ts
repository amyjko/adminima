import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { v4 as uuid } from 'uuid';
import {
	admin,
	anonClient,
	cleanup,
	createInvite,
	createTestOrg,
	expectNoError,
	joinOrg,
	readRow,
	trackOrg,
	type TestOrg
} from './harness';

/**
 * Boundaries between organizations.
 *
 * Every other file works inside one org with people who belong to exactly one org, so none of them
 * can see a row moved from one org into another, a reference that points across orgs, or a policy
 * that assumes a person has a single profile. These tests build two orgs and attack the seam.
 *
 * `home` is private; `away` is public, so its rows are readable by everyone and the only thing
 * standing between a stranger and a write is the write policy itself.
 */

let home: TestOrg;
let away: TestOrg;

/** A process in `away` that only holders of `awayRole` (and away's admins) may edit. */
let awayProcess: string;
let awayRole: string;

beforeAll(async () => {
	[home, away] = await Promise.all([
		createTestOrg('Security Home'),
		createTestOrg('Security Away')
	]);
	expectNoError(
		(await admin.from('orgs').update({ visibility: 'public' }).eq('id', away.id)).error,
		'make away public'
	);

	const { data: role, error: roleError } = await admin
		.from('roles')
		.insert({ orgid: away.id, title: 'Away accountable' })
		.select()
		.single();
	expectNoError(roleError, 'away role');
	awayRole = role!.id;

	const { data: process, error: processError } = await admin
		.from('processes')
		.insert({ orgid: away.id, title: 'Away process', accountable: awayRole })
		.select()
		.single();
	expectNoError(processError, 'away process');
	awayProcess = process!.id;
});

afterAll(cleanup);

describe('profiles stay in their org', () => {
	it('a member cannot move their own profile into another org', async () => {
		await home.member.client
			.from('profiles')
			.update({ orgid: away.id })
			.eq('id', home.member.profileid);
		expect((await readRow('profiles', home.member.profileid))?.orgid).toBe(home.id);
	});

	it('an admin cannot move their admin profile into another org', async () => {
		await home.admin.client
			.from('profiles')
			.update({ orgid: away.id })
			.eq('id', home.admin.profileid);
		const row = await readRow('profiles', home.admin.profileid);
		expect(row?.orgid).toBe(home.id);
		// The point of the attack: arriving in the other org as an admin.
		const { data } = await admin
			.from('profiles')
			.select('id')
			.eq('orgid', away.id)
			.eq('personid', home.admin.id);
		expect(data).toEqual([]);
	});

	it('nobody can hand their profile to a different person', async () => {
		await home.member.client
			.from('profiles')
			.update({ personid: home.outsider.id })
			.eq('id', home.member.profileid);
		expect((await readRow('profiles', home.member.profileid))?.personid).toBe(home.member.id);
	});

	it('a member can still rename themselves', async () => {
		const { error } = await home.member.client
			.from('profiles')
			.update({ name: 'Renamed self' })
			.eq('id', home.member.profileid);
		expectNoError(error, 'self rename');
		expect((await readRow('profiles', home.member.profileid))?.name).toBe('Renamed self');
	});
});

describe('assignments cannot reach across orgs', () => {
	it("an admin cannot assign their own profile to another org's role", async () => {
		await home.admin.client
			.from('assignments')
			.insert({ orgid: home.id, roleid: awayRole, profileid: home.admin.profileid });
		const { data } = await admin.from('assignments').select('*').eq('roleid', awayRole);
		expect(data).toEqual([]);
	});

	it("an admin cannot assign another org's profile to their role", async () => {
		const { data: role } = await admin
			.from('roles')
			.insert({ orgid: home.id, title: 'Home role' })
			.select()
			.single();
		await home.admin.client
			.from('assignments')
			.insert({ orgid: home.id, roleid: role!.id, profileid: away.member.profileid });
		const { data } = await admin.from('assignments').select('*').eq('roleid', role!.id);
		expect(data).toEqual([]);
	});

	it('a cross-org assignment already in the data grants nothing in the other org', async () => {
		// Rows like this could have been written before the insert check existed. The policies that
		// read assignments must look at the process's org, not the assignment's.
		expectNoError(
			(
				await admin
					.from('assignments')
					.upsert({ orgid: home.id, roleid: awayRole, profileid: home.admin.profileid })
			).error,
			'legacy assignment'
		);

		await home.admin.client.from('processes').update({ title: 'Hijacked' }).eq('id', awayProcess);
		await home.admin.client.from('processes').delete().eq('id', awayProcess);

		const row = await readRow('processes', awayProcess);
		expect(row).not.toBeNull();
		expect(row?.title).toBe('Away process');

		await admin.from('assignments').delete().eq('roleid', awayRole).eq('orgid', home.id);
	});
});

describe('steps cannot be planted in another org', () => {
	it("an admin cannot add a step to another org's process under their own org", async () => {
		await home.admin.client
			.from('hows')
			.insert({ orgid: home.id, processid: awayProcess, what: 'Planted', visibility: 'public' });
		const { data } = await admin.from('hows').select('id').eq('processid', awayProcess);
		expect(data).toEqual([]);
	});

	it("a member cannot add a step to another org's unowned process", async () => {
		const { data: unowned } = await admin
			.from('processes')
			.insert({ orgid: away.id, title: 'Unowned' })
			.select()
			.single();
		await home.member.client
			.from('hows')
			.insert({ orgid: home.id, processid: unowned!.id, what: 'Planted', visibility: 'public' });
		const { data } = await admin.from('hows').select('id').eq('processid', unowned!.id);
		expect(data).toEqual([]);
	});
});

describe('changes are suggested as yourself', () => {
	async function changesIn(orgid: string, what: string) {
		const { data } = await admin
			.from('suggestions')
			.select('*')
			.eq('orgid', orgid)
			.eq('what', what);
		return data ?? [];
	}

	it('a signed-out visitor cannot suggest a change, even in a public org', async () => {
		const what = `anon-${uuid()}`;
		await anonClient()
			.from('suggestions')
			.insert({ orgid: away.id, who: away.admin.id, what, visibility: 'public' });
		expect(await changesIn(away.id, what)).toEqual([]);
	});

	it('a member cannot suggest a change in someone else’s name', async () => {
		const what = `spoof-${uuid()}`;
		await home.member.client
			.from('suggestions')
			.insert({ orgid: home.id, who: home.admin.id, what, visibility: 'org' });
		expect(await changesIn(home.id, what)).toEqual([]);
	});

	it('an outsider cannot suggest a change in a private org', async () => {
		const what = `private-${uuid()}`;
		await home.outsider.client
			.from('suggestions')
			.insert({ orgid: home.id, who: home.outsider.id, what, visibility: 'org' });
		expect(await changesIn(home.id, what)).toEqual([]);
	});

	it('an outsider can suggest a change in a public org, as themselves', async () => {
		const what = `public-${uuid()}`;
		const { error } = await away.outsider.db.createChange(
			away.outsider.id,
			away.id,
			what,
			'',
			'public',
			[],
			[]
		);
		expectNoError(error, 'outsider createChange');
		const rows = await changesIn(away.id, what);
		expect(rows).toHaveLength(1);
		expect(rows[0].who).toBe(away.outsider.id);
	});

	it('the author cannot move a change into another org or hand it to someone else', async () => {
		const { data: change } = await home.member.db.createChange(
			home.member.id,
			home.id,
			'Mine',
			'',
			'org',
			[],
			[]
		);
		await home.member.client.from('suggestions').update({ orgid: away.id }).eq('id', change!.id);
		await home.member.client
			.from('suggestions')
			.update({ who: home.admin.id })
			.eq('id', change!.id);
		const row = await readRow('suggestions', change!.id);
		expect(row?.orgid).toBe(home.id);
		expect(row?.who).toBe(home.member.id);
	});

	it('someone in two orgs can still edit a change they lead', async () => {
		// The lead check looked up "the" profile of the caller, which fails outright once a person
		// has a profile in more than one org.
		const leadProfile = await joinOrg(away, home.member, 'Away lead');
		const { data: change, error } = await admin
			.from('suggestions')
			.insert({
				orgid: away.id,
				who: away.admin.id,
				what: 'Led change',
				visibility: 'org',
				lead: leadProfile
			})
			.select()
			.single();
		expectNoError(error, 'insert led change');

		const result = await home.member.db.udpateChangeWhat(change!, 'Edited by lead');
		expectNoError(result.error, 'lead edit');
		expect((await readRow('suggestions', change!.id))?.what).toBe('Edited by lead');
	});
});

describe('comments are written as yourself', () => {
	it('a member cannot insert a comment attributed to someone else', async () => {
		const id = uuid();
		await home.member.client
			.from('comments')
			.insert({ id, orgid: home.id, who: home.admin.id, what: 'Forged' });
		expect(await readRow('comments', id)).toBeNull();
	});

	it('a signed-out visitor cannot insert a comment in a public org', async () => {
		const id = uuid();
		await anonClient()
			.from('comments')
			.insert({ id, orgid: away.id, who: away.admin.id, what: 'Anon' });
		expect(await readRow('comments', id)).toBeNull();
	});
});

describe('organizations are created only through an invite', () => {
	it('a signed-out visitor cannot insert an org directly', async () => {
		const name = `anon-org-${uuid()}`;
		await anonClient().from('orgs').insert({ name });
		const { data } = await admin.from('orgs').select('id').eq('name', name);
		expect(data).toEqual([]);
	});

	it('a signed-in person cannot insert an org directly', async () => {
		const name = `direct-org-${uuid()}`;
		await home.outsider.client.from('orgs').insert({ name });
		const { data } = await admin.from('orgs').select('id').eq('name', name);
		expect(data).toEqual([]);
	});

	it('create_org refuses to make someone else the admin', async () => {
		const invite = await createInvite();
		const name = `spoofed-${uuid()}`;
		const { data } = await home.outsider.db.createOrganization(
			name,
			'Victim',
			invite,
			home.member.id,
			home.member.email
		);
		if (typeof data === 'string') trackOrg(data);
		expect(data).toBeNull();
		const { data: orgs } = await admin.from('orgs').select('id').eq('name', name);
		expect(orgs).toEqual([]);
		// And the invite is still good for its rightful use.
		expect((await readRow('invites', invite))?.used).toBe(false);
	});

	it('create_org will not use an invite twice', async () => {
		const invite = await createInvite();
		const first = await home.outsider.db.createOrganization(
			`first-${uuid()}`,
			'Me',
			invite,
			home.outsider.id,
			home.outsider.email
		);
		expect(typeof first.data).toBe('string');
		trackOrg(first.data!);

		const name = `second-${uuid()}`;
		const second = await home.outsider.db.createOrganization(
			name,
			'Me',
			invite,
			home.outsider.id,
			home.outsider.email
		);
		if (typeof second.data === 'string') trackOrg(second.data);
		expect(second.data).toBeNull();
		const { data } = await admin.from('orgs').select('id').eq('name', name);
		expect(data).toEqual([]);
	});

	it('a signed-out visitor cannot call create_org', async () => {
		const invite = await createInvite();
		const { data } = await anonClient().rpc('create_org', {
			adminname: 'Anon',
			orgname: `anon-rpc-${uuid()}`,
			invite,
			uid: home.member.id,
			email: home.member.email
		});
		if (typeof data === 'string') trackOrg(data);
		expect(data ?? null).toBeNull();
		expect((await readRow('invites', invite))?.used).toBe(false);
	});
});

describe('invites are private', () => {
	it('nobody but the service role can read invites', async () => {
		await createInvite();
		const { data: anon } = await anonClient().from('invites').select('*');
		const { data: signedIn } = await home.admin.client.from('invites').select('*');
		expect(anon ?? []).toEqual([]);
		expect(signedIn ?? []).toEqual([]);
	});
});

describe('accounts', () => {
	it('a person cannot change the email on their account record', async () => {
		// Profiles link to accounts by email, so claiming someone else's address would let a person
		// inherit any profile later added for it.
		await home.member.client
			.from('people')
			.update({ email: 'someone-else@example.com' })
			.eq('id', home.member.id);
		expect((await readRow('people', home.member.id))?.email).toBe(home.member.email);
	});
});
