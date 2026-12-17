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

    // Exercise every page-size option and filters that find entries beyond page one.
    const extraContacts = [];
    for (let i = 1; i <= 103; i++) {
      const suffix = String(i).padStart(3, '0');
      const response = await context.request.post('/api/addressbook', {
        data: { callsign: 'OE3T' + suffix, name: 'Kontakt ' + suffix },
      });
      assert.equal(response.status(), 201, await response.text());
      extraContacts.push(await response.json());
    }
    const groupMembers = extraContacts[102].id;
    for (let i = 1; i <= 12; i++) {
      const name = 'Team ' + String(i).padStart(2, '0');
      const response = await context.request.post('/api/addressbook-groups', {
        data: { name, member_ids: i === 1 || i === 12 ? [groupMembers] : [] },
      });
      assert.equal(response.status(), 201, await response.text());
    }

    await page.reload();
    await page.locator('#addressbook_nav').click();
    const search = page.locator('#addressbook_search');
    const pageSize = page.locator('#addressbook_page_size');
    const prev = page.locator('#addressbook_prev');
    const next = page.locator('#addressbook_next');
    const info = page.locator('#addressbook_page_info');
    const contactRows = page.locator('#addressbook_table tbody tr:not(.addressbook-empty)');
    const groupRows = page.locator('#addressbook_group_table tbody tr:not(.addressbook-empty)');
    await info.filter({ hasText: '1–10 von 105 Einträgen' }).waitFor();
    assert.equal(await pageSize.inputValue(), '10');
    assert.equal(await contactRows.count(), 10);
    assert.equal(await prev.isVisible(), false);
    await page.locator('#addressbook_table thead').getByText('Name', { exact: true }).waitFor();
    await next.click();
    assert.equal(await contactRows.count(), 10);
    await contactRows.getByText('OE3T009', { exact: true }).waitFor();
    assert.equal(await prev.isVisible(), true);
    await prev.click();
    await next.click();
    await search.fill('oe3t103');
    assert.equal(await contactRows.count(), 1);
    await contactRows.getByText('OE3T103', { exact: true }).waitFor();
    assert.equal(await prev.isVisible(), false);
    assert.equal(await next.isVisible(), false);
    await search.fill('kontakt 103');
    assert.equal(await contactRows.count(), 1);
    await contactRows.getByText('OE3T103', { exact: true }).waitFor();
    await search.fill('ALICE');
    assert.equal(await contactRows.count(), 1);
    await contactRows.getByText('OE3ABC', { exact: true }).waitFor();
    await search.fill('no-such-contact');
    assert.equal(await contactRows.count(), 0);
    await page.locator('#addressbook_table').getByText('Keine passenden Kontakte gefunden.').waitFor();
    await search.fill('');
    for (const [size, count] of [['50', 50], ['100', 100], ['all', 105], ['10', 10]]) {
      await pageSize.selectOption(size);
      assert.equal(await contactRows.count(), count);
      assert.equal(await next.isVisible(), size !== 'all');
    }

    // Selection spans pages; the header checkbox affects only the current page.
    await page.locator('#addressbook_select_all').check();
    await next.click();
    assert.equal(await page.locator('#addressbook_select_all').isChecked(), false);
    await contactRows.locator('.addressbook-select').first().check();
    assert.equal(await page.locator('#addressbook_selection_label').innerText(), 'E-Mail an Auswahl (11)');
    await page.locator('#addressbook_compose_selected').click();
    await page.locator('#composer').waitFor({ state: 'visible' });
    const selection = (await page.locator('#msg_to').inputValue()).split(/[,;\s]+/).filter(Boolean);
    assert.equal(selection.length, 11);
    assert.equal(selection[0], 'OE3ABC');
    assert.equal(selection[10], 'OE3T009');
    await page.locator('#composer .modal-header button.close').click();
    await page.locator('#composer').waitFor({ state: 'hidden' });
    await page.locator('#addressbook_clear_selection').click();
    assert.equal(await page.locator('#addressbook_compose_selected').isVisible(), false);

    // Independent filters and limits for both tabs.
    await search.fill('alice');
    await pageSize.selectOption('50');
    await page.locator('#addressbook_groups_tab').click();
    await info.filter({ hasText: '1–10 von 12 Einträgen' }).waitFor();
    assert.equal(await search.inputValue(), '');
    assert.equal(await pageSize.inputValue(), '10');
    assert.equal(await groupRows.count(), 10);
    await next.click();
    assert.equal(await groupRows.count(), 2);
    assert.equal(await next.isVisible(), false);
    await prev.click();
    assert.equal(await groupRows.count(), 10);
    await search.fill('oe3t103');
    assert.equal(await groupRows.count(), 2);
    await groupRows.getByText('Team 01', { exact: true }).waitFor();
    await groupRows.getByText('Team 12', { exact: true }).waitFor();
    await search.fill('TEAM 12');
    assert.equal(await groupRows.count(), 1);
    await groupRows.getByText('Team 12', { exact: true }).waitFor();
    await groupRows.locator('.group-compose').click();
    await page.locator('#composer').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#msg_to').inputValue(), 'OE3T103');
    await page.locator('#composer .modal-header button.close').click();
    await page.locator('#composer').waitFor({ state: 'hidden' });
    await search.fill('no-such-group');
    assert.equal(await groupRows.count(), 0);
    await page.locator('#addressbook_group_table').getByText('Keine passenden Gruppen gefunden.').waitFor();
    await search.fill('');
    for (const size of ['50', '100', 'all']) {
      await pageSize.selectOption(size);
      assert.equal(await groupRows.count(), 12);
      assert.equal(await next.isVisible(), false);
      assert.equal(await prev.isVisible(), false);
    }
    await page.locator('#addressbook_contacts_tab').click();
    assert.equal(await search.inputValue(), 'alice');
    assert.equal(await pageSize.inputValue(), '50');
    assert.equal(await contactRows.count(), 1);
    await page.locator('#addressbook_groups_tab').click();
    assert.equal(await search.inputValue(), '');
    assert.equal(await pageSize.inputValue(), 'all');
    assert.equal(await groupRows.count(), 12);
    console.log('Address book search and pagination browser tests passed');
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
