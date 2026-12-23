// The Journal's tests
import { test, expect, trackerTests, stored, sheet, connect } from './.site/tests/kit/common.mjs';

let n = 0;
async function add(page, text) {
	await page.click('label:has(input[value="log"])');
	await page.fill('#date', `2026-0${1 + (n % 9)}-1${n++ % 9}`);  // one entry a day: a new day each time
	if (await page.locator('#edit-posted').isVisible()) await page.click('#edit-posted');  // that day's already posted: add to it
	await page.fill('#text', text);
	await page.click('#save');
	await expect(page.locator('#toast-text')).toBeVisible();
}
const texts = async page => Object.values((await stored(page, 'journal'))?.entries || {}).map(e => e.text).join('\n').split('\n');

trackerTests({ name: 'Journal', store: 'journal', backup: 'safety', add, labels: texts, open: page => page.click('#edit-posted') });

test('a draft survives a refresh', async ({ page }) => {
	await page.goto('./');
	await page.fill('#text', 'Half a thought');
	await page.waitForTimeout(1500);
	await page.reload();
	await expect(page.locator('#text')).toHaveValue('Half a thought');
});

test('back on the same Sheet, what was deleted meanwhile stays deleted', async ({ page, device }) => {
	await sheet.reset();
	const key = await sheet.key();
	await page.goto('./');
	await connect(page, key);
	await add(page, 'Stays');
	await add(page, 'Goes');
	await expect.poll(async () => JSON.stringify(await sheet.dump()), { timeout: 15000 }).toContain('Goes');
	await expect.poll(async () => (await stored(page, 'journal')).queue.length).toBe(0);
	await page.click('#open-settings');
	await page.click('#edit-sheet');
	await page.click('#disconnect');
	await page.click('#settings [data-close]');
	const other = await device();
	await other.goto('./');
	await connect(other, key);
	const day = Object.values((await stored(other, 'journal')).entries).find(e => e.text === 'Goes').date;
	await other.fill('#date', day);
	await other.click('#edit-posted');
	await other.click('#delete');
	await other.click('#ask-yes');
	await expect.poll(async () => JSON.stringify(await sheet.dump()), { timeout: 15000 }).not.toContain('Goes');
	await connect(page, key);
	expect(await texts(page)).toContain('Stays');
	expect(await texts(page)).not.toContain('Goes');
});

test('discarding a draft asks first', async ({ page }) => {
	await page.goto('./');
	await page.fill('#text', 'Half a thought');
	await page.waitForTimeout(1500);
	await page.reload();
	await page.click('#discard-draft');
	await page.click('#ask-no');
	await expect(page.locator('#text')).toHaveValue('Half a thought');
	await page.click('#discard-draft');
	await page.click('#ask-yes');
	await expect(page.locator('#text')).toHaveValue('');
});
