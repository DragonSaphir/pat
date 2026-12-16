// Browser smoke test against an isolated Pat HTTP server. No messages are sent.
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');

async function main() {
  const baseURL = process.argv[2];
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    headless: true,
  });
  try {
    const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 900 } });
    // Avoid contacting Winlink or checking for upstream updates during the test.
    await context.route('**/api/winlink-account/password-recovery-email', (route) => route.abort());
    await context.route('**/api/new-release-check', (route) => route.abort());
    for (const [callsign, name] of [['OE3ABC', 'Alice'], ['OE3DEF', 'Bob']]) {
      const response = await context.request.post('/api/addressbook', { data: { callsign, name } });
      assert.equal(response.status(), 201, await response.text());
    }
    const page = await context.newPage();
    page.on('dialog', (dialog) => dialog.accept());
    page.setDefaultTimeout(15000);
    await page.goto('/ui');
    await page.locator('#addressbook_nav').click();
    await page.locator('#addressbook_table').getByText('OE3ABC', { exact: true }).waitFor();
    await page.locator('#addressbook_groups_tab').click();

    // Create an empty group, then edit it and select two real contacts.
    await page.locator('#addressbook_group_add').click();
    await page.locator('#addressbook_group_name').fill('Funkteam');
    await page.locator('#addressbook_group_save').click();
    const groupRow = page.locator('#addressbook_group_table tbody tr').filter({ hasText: 'Funkteam' });
    await groupRow.waitFor();
    assert.equal(await groupRow.locator('.group-compose').isDisabled(), true);
    await groupRow.locator('.group-edit').click();
    await page.locator('#addressbook_group_members label').filter({ hasText: 'OE3ABC' }).getByRole('checkbox').check();
    await page.locator('#addressbook_group_members label').filter({ hasText: 'OE3DEF' }).getByRole('checkbox').check();
    await page.locator('#addressbook_group_save').click();
    await groupRow.getByText('OE3ABC, OE3DEF', { exact: true }).waitFor();

    // Reopen the page to ensure the saved membership is loaded from disk.
    await page.reload();
    await page.locator('#addressbook_nav').click();
    await page.locator('#addressbook_groups_tab').click();
    await groupRow.getByText('OE3ABC, OE3DEF', { exact: true }).waitFor();
    await groupRow.locator('.group-compose').click();
    await page.locator('#composer').waitFor({ state: 'visible' });
    const recipients = await page.locator('#msg_to').inputValue();
    assert.deepEqual(recipients.split(/[,;\s]+/).filter(Boolean), ['OE3ABC', 'OE3DEF']);
    await page.locator('#composer .modal-header button.close').click();
    await page.locator('#composer').waitFor({ state: 'hidden' });

    // A group delete leaves its contacts untouched.
    await groupRow.locator('.group-delete').click();
    await groupRow.waitFor({ state: 'detached' });
    await page.locator('#addressbook_contacts_tab').click();
    await page.locator('#addressbook_table').getByText('OE3ABC', { exact: true }).waitFor();
    await page.locator('#addressbook_table').getByText('OE3DEF', { exact: true }).waitFor();
    console.log('Address book group browser smoke test passed');
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
