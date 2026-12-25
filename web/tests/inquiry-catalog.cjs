// Run against an isolated Pat HTTP server. No Winlink connection is made.
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
  try {
    const context = await browser.newContext({ baseURL: process.argv[2], viewport: { width: 390, height: 844 } });
    await context.route('**/api/winlink-account/password-recovery-email', (route) => route.abort());
    await context.route('**/api/new-release-check', (route) => route.abort());
    const page = await context.newPage();
    page.on('dialog', (dialog) => dialog.accept());
    page.setDefaultTimeout(15000);
    await page.goto('/ui');

    // The update action prepares a normal, unsent LIST request.
    if (await page.locator('.navbar-toggle').isVisible()) await page.locator('.navbar-toggle').click();
    await page.locator('.navbar .dropdown-toggle').filter({ hasText: 'Action' }).click();
    await page.locator('#updateInquiryCatalog').click();
    await page.locator('#composer').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#msg_to').inputValue(), 'INQUIRY');
    assert.equal(await page.locator('#msg_subject').inputValue(), 'REQUEST');
    assert.equal(await page.locator('#msg_body').inputValue(), 'LIST');
    assert.equal(await page.locator('#msg_p2p_only').isChecked(), false);

    // Open the inquiry dialog from Compose and cancel without changing the draft.
    await page.locator('#inquiriesBtn').click();
    await page.locator('#inquiryModal').waitFor({ state: 'visible' });
    await page.locator('#inquiryModal .modal-footer [data-dismiss="modal"]').click();
    await page.locator('#composer').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#msg_body').inputValue(), 'LIST');

    await page.locator('#inquiriesBtn').click();
    await page.locator('#inquiryModal').waitFor({ state: 'visible' });
    await page.locator('#inquiryCatalogStatus').filter({ hasText: 'No inquiry catalog available' }).waitFor();
    await page.locator('#inquiryCatalogFile').setInputFiles({
      name: 'catalog.txt', mimeType: 'text/plain', buffer: Buffer.from(
        'WL2K_USERS\tCMS_STATUS\tCMS Status\t2018\n' +
        'WL2K_USERS\tWL2K_NEARBY\tNearby stations\t20000\n' +
        'WL2K_RMS\tPUB_PACKET\tPacket gateways\t312\n'
      ),
    });
    await page.locator('#inquiryCatalogStatus').filter({ hasText: '3 entries' }).waitFor();
    await page.locator('#inquirySearch').fill('nearby');
    await page.locator('#inquiryList label').filter({ hasText: 'WL2K_NEARBY' }).getByRole('checkbox').check();
    assert.equal(await page.locator('#inquiryList label').count(), 1);
    await page.locator('#inquirySearch').fill('');
    await page.locator('#inquiryCategory').selectOption('WL2K_RMS');
    await page.locator('#inquiryList label').filter({ hasText: 'PUB_PACKET' }).getByRole('checkbox').check();
    assert.equal(await page.locator('#inquirySelectionCount').innerText(), '2 selected');
    await page.locator('#useInquiries').click();
    await page.locator('#composer').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#msg_to').inputValue(), 'INQUIRY');
    assert.equal(await page.locator('#msg_subject').inputValue(), 'REQUEST');
    assert.equal(await page.locator('#msg_body').inputValue(), 'WL2K_NEARBY\nPUB_PACKET');
    assert.equal(await page.locator('#msg_p2p_only').isChecked(), false);

    // Saved catalog survives page reload. Validate a failed import does not erase it.
    const failed = await context.request.post('/api/inquirycatalog/import', { data: 'not a catalog' });
    assert.equal(failed.status(), 400);
    await page.reload();
    const result = await context.request.get('/api/inquirycatalog');
    assert.equal(result.status(), 200);
    assert.equal((await result.json()).entries.length, 3);
    console.log('Inquiry catalog mobile browser smoke test passed');
  } finally {
    await browser.close();
  }
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
