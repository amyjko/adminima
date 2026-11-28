<script module lang="ts">
	export const Delete = '×';
	export const Confirm = '✓';

	/**
	 * Whether a button's own content is enough to name it. A button that shows words is named by
	 * them, and its tip only describes it: an aria-label would replace what's on screen, so someone
	 * using voice control couldn't say "click Log out" and someone reading along would hear words
	 * that aren't there. A button showing only a symbol (×, ✎, ⏶, B) needs its tip as its name.
	 */
	export function namedByContent(text: string): boolean {
		return /\p{L}{2,}/u.test(text);
	}
</script>

<script lang="ts">
	interface Props {
		action: () => void;
		tip: string;
		active?: boolean;
		submit?: boolean;
		warning?: boolean;
		end?: boolean;
		chromeless?: boolean;
		children?: import('svelte').Snippet;
		onkeydown?: (event: KeyboardEvent) => void;
		/** For a button that turns something on and off, such as bold in a toolbar. */
		pressed?: boolean | undefined;
		/** A toolbar is one tab stop, so all but one of its buttons are taken out of the order. */
		tabindex?: number | undefined;
		/**
		 * The keystroke for this command, written the way the platform writes it. It goes in the
		 * tooltip, where it can be seen, and in aria-keyshortcuts, which is where a screen reader
		 * expects to find it -- rather than in the accessible name, which is read out every time.
		 */
		shortcut?: string | undefined;
		/** The same keystroke in the form aria-keyshortcuts takes, such as "Control+B". */
		keys?: string | undefined;
	}

	let {
		action,
		tip,
		active = true,
		submit = false,
		warning = false,
		end = false,
		chromeless = false,
		children,
		onkeydown,
		pressed = undefined,
		tabindex = undefined,
		shortcut = undefined,
		keys = undefined
	}: Props = $props();

	let confirm = $state(false);
	const confirmation = $derived(`Confirm: ${tip}`);

	/** Until the content can be read, label it, which is right for every symbol-only button. */
	let worded = $state(false);

	/**
	 * The content is a snippet, so read what it rendered, and keep reading as it changes. Attached
	 * rather than bound, so it starts and stops with the button itself, which the confirmation
	 * unmounts while it shows.
	 */
	function watchContent(button: HTMLButtonElement) {
		const update = () => (worded = namedByContent(button.textContent ?? ''));
		update();
		const observer = new MutationObserver(update);
		observer.observe(button, { childList: true, characterData: true, subtree: true });
		return () => observer.disconnect();
	}
</script>

{#if confirm}
	<div class="row">
		<button type="button" aria-label="Cancel" title="Cancel" onclick={() => (confirm = false)}>
			{Delete}
		</button><button
			type={submit ? 'submit' : 'button'}
			class:warning
			aria-label={confirmation}
			title={confirmation}
			{onkeydown}
			onclick={action}
		>
			{Confirm}
		</button>
	</div>
{:else}
	<button
		{@attach watchContent}
		class:warning
		class:end
		class:chromeless
		type={submit ? 'submit' : 'button'}
		aria-disabled={!active}
		aria-pressed={pressed === undefined ? null : pressed}
		{tabindex}
		title={shortcut ? `${tip} (${shortcut})` : tip}
		aria-label={worded ? undefined : tip}
		aria-keyshortcuts={keys}
		{onkeydown}
		onclick={(event) => {
			if (warning) confirm = true;
			else if (active) {
				action();
				event.stopPropagation();
				event.preventDefault();
			}
		}}
	>
		{@render children?.()}
	</button>
{/if}

<style>
	button {
		border-radius: var(--radius);
		background: var(--chrome);
		font-family: var(--font);
		font-weight: normal;
		font-size: var(--small-size);
		color: var(--foreground);
		border: var(--chrome) var(--thickness) solid;
		cursor: pointer;
		white-space: nowrap;
		display: inline-flex;
		align-items: center;
		user-select: none;
	}

	button.chromeless {
		background: transparent;
		border: none;
		color: currentColor;
		padding: 0;
	}

	button:active {
		transform: scale(0.95, 0.95);
		color: var(--foreground);
	}

	.end {
		align-self: flex-end;
	}

	.warning {
		background: var(--error);
		color: var(--background);
	}

	button:not([aria-disabled='true']):hover,
	button:not([aria-disabled='true']):focus {
		transform: scale(1, 1.1);
	}

	button[aria-disabled='true'] {
		background: transparent;
		border: var(--chrome) var(--thickness) dotted;
		cursor: default;
	}

	button.chromeless[aria-disabled='true'] {
		border: none;
		color: var(--chrome);
	}

	button:focus {
		outline: var(--focus) solid var(--thickness);
	}

	.row {
		display: flex;
		flex-direction: row;
		align-items: baseline;
	}
</style>
