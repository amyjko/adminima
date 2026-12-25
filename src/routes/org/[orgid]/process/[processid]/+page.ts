import Organization from '#database/Organization.ts';
import { noAccess } from '#types/Locales.ts';
import { error } from '@sveltejs/kit';
import { validate as isValidUUID } from 'uuid';
import type { PageLoadEvent } from './$types';

export async function load({ parent, params }: PageLoadEvent) {
	const { supabase, org, uid } = await parent();

	let process = isValidUUID(params.processid)
		? await Organization.queryProcess(supabase, params.processid)
		: await Organization.queryProcessByShortName(supabase, org.id, params.processid);

	if (process === null) error(404, noAccess('process'));

	const [
		{ data: hows },
		{ data: roles },
		{ data: changes },
		concerns,
		{ data: personRoles },
		{ data: profiles }
	] = await Promise.all([
		Organization.queryProcessHows(supabase, process.id),
		Organization.queryRoles(supabase, org.id),
		Organization.queryProcessChanges(supabase, process.id),
		Organization.queryConcerns(supabase, org.id),
		Organization.queryPersonRoles(supabase, org.id, uid),
		Organization.queryProfiles(supabase, org.id)
	]);

	if (
		hows === null ||
		roles === null ||
		changes === null ||
		concerns === null ||
		personRoles === null ||
		profiles === null
	)
		error(404, noAccess('process'));

	return {
		process,
		hows,
		roles,
		changes,
		concerns,
		personRoles: personRoles.map((r) => r.roleid),
		profiles
	};
}
