<script module lang="ts">
	export const OrgSymbol = Symbol('organization');
	export type OrgContext = {
		org: OrganizationRow;
		admin: boolean;
		member: boolean;
		/**
		 * Whether the viewer can see the whole organization, not just its public items: its roles,
		 * who holds them, and all of its processes and changes. Mirrors the SELECT policies on
		 * roles, assignments and processes: members, or anyone if the organization is public.
		 */
		visible: boolean;
		counts: {
			roles: number;
			profiles: number;
			processes: number;
			changes: number;
		};
		shortRoles: { id: string; short: string[]; title: string }[];
		shortProcesses: { id: string; short: string[]; title: string; state: string }[];
	};
	export function getOrg(): () => OrgContext {
		return getContext<() => OrgContext>(OrgSymbol);
	}
</script>

<script lang="ts">
	import { getDB } from '#routes/+layout.svelte';
	import { getContext, onMount, setContext, untrack } from 'svelte';
	import { refresh } from '#routes/errors.svelte.ts';
	import { type OrganizationRow, type RealtimeStatus } from '#database/Organization.ts';
	import { navigating } from '$app/state';
	import Loading from '#lib/Loading.svelte';
	import Button from '#lib/Button.svelte';

	let { data, children } = $props();

	let loading = $state(false);

	/** How live updates for this organization are doing. Only 'disconnected' is worth showing. */
	let realtime = $state<RealtimeStatus>('connecting');

	const dbContext = getDB();
	const db = $derived(dbContext());

	// Create a state to store the current organization. We'll store this as context.
	let context: OrgContext = $derived({
		org: data.org,
		admin: data.admin,
		member: data.member,
		visible: data.member || data.org.visibility === 'public',
		counts: data.counts,
		shortRoles: data.shortRoles,
		shortProcesses: data.shortProcesses
	});

	// svelte-ignore state_referenced_locally
	setContext(OrgSymbol, () => context);

	/** Whether an update arrived during a navigation, and so still needs a reload. */
	let missed = $state(false);

	// When realtime reports revised data, reload all data and render accordingly. Reloading during a
	// navigation would interfere with it, so wait until it's over.
	function updateOrg() {
		if (navigating.to !== null) {
			missed = true;
			return;
		}
		loading = true;
		refresh().finally(() => (loading = false));
	}

	// Catch up once the navigation ends. Moving within an organization doesn't reload this layout's
	// data, so skipping the update would leave it stale. This is an effect rather than
	// afterNavigate, which doesn't run when a navigation is cancelled.
	$effect(() => {
		if (missed && navigating.to === null) {
			missed = false;
			untrack(updateOrg);
		}
	});

	onMount(() => {
		// When this layout mounts, listen to realtime changes on the organization payload.
		const orgid = data.org.id;

		// Listen to realitime changes on the organization, tracking the connection so we can say
		// when it's gone for good.
		db.listen(context.org, updateOrg, (status) => (realtime = status));

		/**
		 * Connections often die while a tab sits in the background. Rather than wait out the retry
		 * schedule when someone comes back to it, try again immediately.
		 */
		function retry() {
			if (document.visibilityState === 'visible') db.reconnect(orgid, { reset: true });
		}

		document.addEventListener('visibilitychange', retry);
		window.addEventListener('online', retry);

		// When this layout unmounts, unsubscribe from the organization realitime updates.
		return () => {
			document.removeEventListener('visibilitychange', retry);
			window.removeEventListener('online', retry);
			if (orgid) db.ignore(orgid, updateOrg);
		};
	});
</script>

{@render children()}
{#if loading || realtime === 'disconnected'}
	<div class="banner">
		{#if loading}<Loading />{/if}
		{#if realtime === 'disconnected'}
			<div class="stale">
				<span>This page is out of date.</span>
				<Button tip="Reload this page to see the latest changes" action={() => location.reload()}>
					Reload
				</Button>
			</div>
		{/if}
	</div>
{/if}

<style>
	.banner {
		position: fixed;
		left: 0;
		right: 0;
		top: var(--spacing);
		display: flex;
		flex-direction: row;
		align-items: center;
		justify-content: center;
		gap: var(--spacing);
	}

	.stale {
		display: flex;
		flex-direction: row;
		align-items: center;
		gap: var(--spacing);
		background: var(--error);
		color: var(--background);
		padding: calc(2 * var(--padding));
		border-radius: var(--radius);
		border: 1px solid var(--border);
	}
</style>
