import type { PageLoadEvent } from './$types';

export async function load({ parent }: PageLoadEvent) {
	const { supabase } = await parent();

	const { data, error } = await supabase
		.from('orgs')
		.select('id, name')
		.eq('visibility', 'public')
		.limit(5);

	return {
		orgs: error ? null : data
	};
}
