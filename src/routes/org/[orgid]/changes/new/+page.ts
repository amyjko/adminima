import Organization from '#database/Organization.ts';
import { error } from '@sveltejs/kit';
import type { PageLoadEvent } from './$types';

export async function load({ parent, params }: PageLoadEvent) {
	const { supabase, org } = await parent();

	const [{ data: roles }, { data: processes }] = await Promise.all([
		Organization.queryRoles(supabase, org.id),
		Organization.queryProcesses(supabase, org.id)
	]);

	if (roles === null || processes === null)
		error(404, 'Unable to retrieve roles and processes for new change.');

	return {
		roles,
		processes
	};
}
