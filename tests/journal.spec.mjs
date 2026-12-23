// The Journal's tests
import { test, expect, trackerTests, stored } from '../.site/tests/kit/common.mjs';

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

trackerTests({ name: 'Journal', store: 'journal', backup: 'safety', add, labels: texts });

test('a draft survives a refresh', async ({ page }) => {
	await page.goto('./');
	await page.fill('#text', 'Half a thought');
	await page.waitForTimeout(1500);
	await page.reload();
	await expect(page.locator('#text')).toHaveValue('Half a thought');
});
