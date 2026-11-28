<script lang="ts">
	interface Props {
		children?: import('svelte').Snippet;
	}

	let { children }: Props = $props();
</script>

<div>{@render children?.()}</div>

<style>
	div {
		display: block;
		background-color: var(--warning);
		/* White on this orange is under 3:1; black is over 8:1. */
		color: var(--foreground);
		padding: var(--padding);
		border-radius: var(--radius);
	}
</style>
