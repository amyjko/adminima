import Organization from '#database/Organization.ts';
import { error } from '@sveltejs/kit';
import type { PageLoadEvent } from './$types';

export async function load({ parent }: PageLoadEvent) {
	const { supabase, org } = await parent();

	const [{ data: roles }, { data: teams }, { data: assignments }, { data: profiles }] =
		await Promise.all([
			Organization.queryRoles(supabase, org.id),
			Organization.queryTeams(supabase, org.id),
			Organization.queryAssignments(supabase, org.id),
			Organization.queryProfiles(supabase, org.id)
		]);

	if (roles === null || teams === null || assignments === null || profiles === null)
		error(404, 'Unable to retrieve roles for this organization.');

	return {
		roles,
		teams,
		assignments,
		profiles
	};
}
