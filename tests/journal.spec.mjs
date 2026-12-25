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

// Writes over the entry for a day
async function rewrite(page, date, text) {
	await page.fill('#date', date);
	await page.click('#edit-posted');
	await page.fill('#text', text);
	await page.click('#save');
}
test('an edit made offline doesn\u2019t replace a newer one, and isn\u2019t lost', async ({ page, device }) => {
	await sheet.reset();
	const key = await sheet.key();
	await page.goto('./');
	await connect(page, key);
	await add(page, 'The first version');
	await expect.poll(async () => (await stored(page, 'journal')).queue.length).toBe(0);
	const { date } = Object.values((await stored(page, 'journal')).entries)[0];
	await sheet.type('Journal', 1, 20, 'Mine');  // a column of your own
	await sheet.type('Journal', 2, 20, 'my own note');
	const other = await device();
	await other.goto('./');
	await connect(other, key);

	await other.context().setOffline(true);
	await other.route('https://script.google.com/**', route => route.abort());
	await rewrite(other, date, 'Written offline');
	await page.waitForTimeout(50);
	await rewrite(page, date, 'Written later');
	await expect.poll(async () => JSON.stringify(await sheet.dump()), { timeout: 15000 }).toContain('Written later');
	await other.unroute('https://script.google.com/**');
	await other.context().setOffline(false);

	await expect(other.locator('#toast-text')).toContainText('Older changes', { timeout: 15000 });
	expect(await texts(other)).toEqual(['Written later']);
	const tabs = await sheet.dump();
	expect(JSON.stringify(tabs.Journal)).toContain('my own note');
	expect(JSON.stringify(tabs.Journal)).not.toContain('Written offline');
	expect(JSON.stringify(tabs['Older changes'])).toContain('Written offline');
});

test('a Sheet with the script from before still syncs, and offers the update', async ({ page }) => {
	await sheet.reset();
	await page.route('https://script.google.com/**', async route => {
		const answer = await (await fetch('http://localhost:8171/', { method: 'POST', body: route.request().postData() })).json();
		await route.fulfill({ json: { ok: answer.ok, error: answer.error, tables: answer.tables }, headers: { 'access-control-allow-origin': '*' } });
	});
	await page.goto('./');
	await connect(page, await sheet.key());
	await add(page, 'Still saved');
	await expect.poll(async () => JSON.stringify(await sheet.dump()), { timeout: 15000 }).toContain('Still saved');
	await expect(page.locator('#sync-status')).toContainText('has an update');
	await page.click('#open-settings');
	await expect(page.locator('#script-update')).toContainText('Manage deployments');
	await page.screenshot({ path: 'test-results/update.png' });
	await page.setViewportSize({ width: 390, height: 844 });
	await page.screenshot({ path: 'test-results/update-phone.png' });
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

// A file, as if picked in Settings
const csv = (page, text) => page.setInputFiles('#import-file', { name: 'mine.csv', mimeType: 'text/csv', buffer: Buffer.from(text) });

test('importing asks about days already written, and can replace them or keep them', async ({ page }) => {
	await page.goto('./');
	await csv(page, 'Date,Entry\n2026-03-01,First\n2026-03-02,Second\n,Undated\n');
	await expect(page.locator('#import-text')).toContainText('Found 2 entries in mine.csv');
	await expect(page.locator('#import-more')).toContainText('1 without a date');
	await expect(page.locator('#import-skip')).toBeHidden();
	await page.click('#import-go');
	await expect(page.locator('#import-text')).toContainText('Imported 2 entries.');
	await page.click('#import-cancel');
	await csv(page, 'Date\tEntry\n2026-03-02\tChanged\n2026-03-03\tThird\n');
	await expect(page.locator('#import-text')).toContainText('1 is for a day you\'ve already written');
	await page.click('#import-skip');
	await expect(page.locator('#import-text')).toContainText('Kept what you\'d already written for 1 day');
	expect((await texts(page)).sort()).toEqual(['First', 'Second', 'Third']);
	await csv(page, 'Date,Entry\n2026-03-02,Changed\n');
	await page.click('#import-go');
	expect((await texts(page)).sort()).toEqual(['Changed', 'First', 'Third']);
});

test('a file that isn’t a CSV says so', async ({ page }) => {
	await page.goto('./');
	await page.setInputFiles('#import-file', { name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from('x') });
	await expect(page.locator('#import-text')).toContainText('isn’t a CSV');
	await expect(page.locator('#import-go')).toBeHidden();
	await page.click('#import-dialog [data-close]');
	await expect(page.locator('#import-dialog')).toBeHidden();
});
