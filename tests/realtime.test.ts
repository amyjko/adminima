import { expect, test } from '@playwright/test';
import { admin, cleanup, createTestOrg, insertRow } from '../e2e/harness';

/**
 * Live updates as a reader sees them: the built app, a real browser, and the local Supabase stack.
 * e2e/realtime.test.ts covers the connection itself; this covers what the page does with an update.
 */

test.afterAll(cleanup);

test('a change that arrives while moving between pages shows up once the page loads', async ({
	page
}) => {
	const org = await createTestOrg('Navigation');
	const { error } = await admin.from('orgs').update({ visibility: 'public' }).eq('id', org.id);
	expect(error).toBeNull();

	// What the browser has been told over its live connection, so the test can wait for a
	// notification to arrive instead of guessing how long one takes.
	let received = '';
	page.on('websocket', (socket) =>
		socket.on('framereceived', ({ payload }) => (received += payload.toString()))
	);

	let roles = 0;
	async function addRole() {
		const title = `Role ${++roles}.`;
		await insertRow('roles', { orgid: org.id, title });
		return title;
	}
	/**
	 * The count in the organization's navigation, which only its layout loads. Found by its text
	 * rather than as a link, because it isn't one on the roles page itself.
	 */
	const roleCount = (count: number) =>
		page.locator('main .link', { hasText: new RegExp(`\\b${count}\\s+Roles?\\s*$`) });

	await page.goto(`/org/${org.id}`);
	await expect(roleCount(0)).toBeVisible();

	// The server can report a subscription before it delivers changes, so repeat one until it does.
	await expect(async () => {
		const title = await addRole();
		await expect.poll(() => received.includes(title), { timeout: 1000 }).toBe(true);
	}).toPass({ timeout: 20000 });
	await expect(roleCount(roles)).toBeVisible();

	// Hold the next page open partway through loading. Only the roles page asks for assignments.
	let release = () => {};
	const released = new Promise<void>((resolve) => (release = resolve));
	await page.route('**/rest/v1/assignments*', async (route) => {
		await released;
		await route.continue();
	});
	const held = page.waitForRequest('**/rest/v1/assignments*');
	await roleCount(roles).getByRole('link').click();
	await held;

	// Someone else makes a change, and the browser hears about it before the page arrives.
	const title = await addRole();
	await expect.poll(() => received.includes(title), { timeout: 10000 }).toBe(true);
	await expect(page).toHaveURL(`/org/${org.id}`);

	release();
	await expect(page).toHaveURL(/\/roles$/);
	await expect(roleCount(roles)).toBeVisible();
});
