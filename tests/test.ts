import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/**
 * The application as it ships, checked against a production build: what only breaks once built,
 * and the pages anyone can reach without an account.
 */

async function violations(page: import('@playwright/test').Page) {
	const results = await new AxeBuilder({ page }).analyze();
	// Name the elements too, so a failure says where to look rather than only what rule broke.
	return results.violations.map(
		(v) => `${v.id}: ${v.description} at ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`
	);
}

test('index page has expected h1', async ({ page }) => {
	await page.goto('/');
	await expect(page.getByRole('heading', { name: 'Adminima' })).toBeVisible();
});

test('the index page has no accessibility violations', async ({ page }) => {
	await page.goto('/');
	await expect(page.getByRole('heading', { name: 'Adminima' })).toBeVisible();
	expect(await violations(page)).toEqual([]);
});

test('the login page has no accessibility violations', async ({ page }) => {
	await page.goto('/login');
	await expect(page.getByRole('textbox').first()).toBeVisible();
	expect(await violations(page)).toEqual([]);
});

test('an organization that does not exist is a 404 that says so', async ({ page }) => {
	const response = await page.goto('/org/no-such-organization-anywhere');
	expect(response?.status()).toBe(404);
	await expect(page.getByText('Unable to show organization')).toBeVisible();
});

test('an organization id that does not exist is a 404 too', async ({ page }) => {
	const response = await page.goto('/org/00000000-0000-4000-8000-000000000000');
	expect(response?.status()).toBe(404);
});
