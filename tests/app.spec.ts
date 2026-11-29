import { test, expect, type Page } from '@playwright/test';
const userId = 'bdfe3c81-3e96-4928-aa91-dc4ebabb7e87';
async function mockApp(page: Page, ageDays = 0, expiresIn = 3600) {
  const now = Math.floor(Date.now() / 1000);
  const jwt = `e30.${Buffer.from(JSON.stringify({ sub: userId, exp: now + expiresIn, amr: [{ method: 'password', timestamp: now - ageDays * 86400 }] })).toString('base64url')}.mock`;
  let tickets: any[] = [];
  let comments: any[] = [];
  let attachments: any[] = [];
  let sharedOrder: { ticket_ids: number[]; revision: number } | null = null;
  async function connect(page: Page) {
    await page.addInitScript(({ jwt, now, userId, expiresIn }) => { (window as any).webkitSpeechRecognition = undefined; localStorage.setItem('personal-tickets-auth-v1', JSON.stringify({ access_token: jwt, refresh_token: 'mock-refresh', token_type: 'bearer', expires_at: now + expiresIn, expires_in: expiresIn, user: { id: userId, email: 'owner@example.com', app_metadata: {}, user_metadata: {} } })); }, { jwt, now, userId, expiresIn });
    await page.route('https://fgomaujsdblpzxhnnqrg.supabase.co/**', async route => {
      const req = route.request(); const url = new URL(req.url()); const table = url.pathname.split('/').pop(); const method = req.method();
      if (method === 'OPTIONS') return route.fulfill({ status: 200 });
      if (!url.pathname.includes('/rest/v1/')) return route.fulfill({ json: {} });
      if (table === 'personal_ticket_orders') {
        if (method === 'POST') {
          if (sharedOrder) return route.fulfill({ status: 409, json: { code: '23505' } });
          sharedOrder = req.postDataJSON();
          return route.fulfill({ json: sharedOrder });
        }
        if (method === 'PATCH') {
          if (!sharedOrder || url.searchParams.get('revision') !== `eq.${sharedOrder.revision}`) return route.fulfill({ json: [] });
          sharedOrder = req.postDataJSON();
        }
        return route.fulfill({ json: sharedOrder ? [sharedOrder] : [] });
      }
      let records = table === 'personal_tickets' ? tickets : table === 'personal_ticket_comments' ? comments : attachments;
      let result: any = records;
      const id = url.searchParams.get('id')?.replace('eq.', '');
      const ticketId = url.searchParams.get('ticket_id')?.replace('eq.', '');
      if (method === 'POST') { const data = req.postDataJSON(); const item = { ...data, id: table === 'personal_tickets' ? 1001 + tickets.length : crypto.randomUUID(), user_id: userId, archived: data.archived ?? false, completed_at: data.status === 'Done' ? new Date().toISOString() : null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }; records.push(item); result = item; }
      else if (method === 'PATCH') { const item = records.find(t => String(t.id) === id); const changes = req.postDataJSON();
        if (table === 'personal_tickets' && 'status' in changes && changes.status !== item.status) {
          item.completed_at = changes.status === 'Done' ? new Date().toISOString() : null;
        }
        Object.assign(item, changes); result = item; }
      else if (method === 'DELETE') { records = records.filter(t => String(t.id) !== id); if (table === 'personal_tickets') tickets = records; else if (table === 'personal_ticket_comments') comments = records; else attachments = records; result = null; }
      else if (ticketId) result = records.filter(t => String(t.ticket_id) === ticketId);
      return route.fulfill({ json: result, headers: { 'content-range': `0-${records.length}/${records.length}` } });
    });
  }
  await connect(page);
  return { getTickets: () => tickets, connect };
}
test('CRUD, comments, find, archive, restore, delete', async ({ page }) => {
  await mockApp(page); await page.goto('./');
  await page.getByRole('textbox', { name: 'Ticket title', exact: true }).fill('Fix kitchen faucet');
  await page.getByRole('textbox', { name: 'Ticket title', exact: true }).press('Enter');
  await expect(page.getByRole('button', { name: /#1001 Fix kitchen faucet/ })).toBeVisible();
  await page.getByRole('button', { name: /#1001 Fix kitchen faucet/ }).click();
  const dialog = page.getByRole('dialog');
  const dataTransfer = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File(['fixture'], 'notes.txt', { type: 'text/plain' }));
    return data;
  });
  await dialog.getByRole('button', { name: /Drop files here/ }).dispatchEvent('drop', { dataTransfer });
  await expect(dialog.getByText('notes.txt', { exact: true })).toBeVisible();
  await dialog.getByLabel('Ticket title').fill('Fix bathroom faucet');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await dialog.getByRole('textbox', { name: 'Comment', exact: true }).fill('Call the plumber');
  await dialog.getByRole('button', { name: 'Add comment' }).click();
  await expect(dialog.getByText('Call the plumber', { exact: true })).toBeVisible();
  await dialog.getByRole('textbox', { name: 'Comment', exact: true }).fill('Parts ordered');
  await dialog.getByRole('button', { name: 'Add comment' }).click();
  await expect(dialog.locator('.comment')).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Edit comment', exact: true }).first().click();
  await dialog.getByRole('textbox', { name: 'Comment', exact: true }).fill('Plumber scheduled');
  await dialog.getByRole('button', { name: 'Save comment' }).click();
  await expect(dialog.getByText('Plumber scheduled', { exact: true })).toBeVisible();
  page.once('dialog', d => d.accept());
  await dialog.getByRole('button', { name: 'Delete comment', exact: true }).last().click();
  await expect(dialog.locator('.comment')).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Archive', exact: true }).click();
  await dialog.getByRole('button', { name: 'Close ticket' }).click();
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await page.getByLabel('Ticket title', { exact: true }).fill('Find bathroom');
  await page.getByRole('button', { name: /#1001 Fix bathroom faucet/ }).click();
  await dialog.getByRole('button', { name: 'Restore', exact: true }).click();
  await dialog.getByRole('button', { name: 'Delete ticket', exact: true }).click();
  await dialog.getByRole('button', { name: 'Delete permanently' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: /#1001/ })).toHaveCount(0);
});
test('90-day session expires even when token expiry is in the future', async ({ page }) => {
  await mockApp(page, 91); await page.goto('./');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByText('Please sign in again to start a new 90-day session.')).toBeVisible();
});
test('mobile layout and empty title validation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await mockApp(page); await page.goto('./');
  await expect(page.getByRole('button', { name: 'Add', exact: true })).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Ticket title', exact: true }).fill('   ');
  await expect(page.getByRole('button', { name: 'Add', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/mobile.png', fullPage: true });
});
async function mockVoice(page: Page) {
  await page.addInitScript(() => {
    class MockRecognition {
      onresult: any; onend: any; onerror: any;
      constructor() { (window as any).recognition = this; }
      start() {} stop() { this.onend?.(); } abort() {}
    }
    (window as any).SpeechRecognition = MockRecognition;
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: async () => ({ getTracks: () => [{ stop() {} }] }) });
    (window as any).AudioContext = class { state = 'running'; async resume() {} async close() {} createAnalyser() { return { fftSize: 1024, getFloatTimeDomainData(data: Float32Array) { data.fill(0); } }; } createMediaStreamSource() { return { connect() {} }; } };
  });
}
test('voice saves once after 3 seconds of silence with parsed fields', async ({ page }) => {
  const state = await mockApp(page); await mockVoice(page); await page.goto('./');
  await page.waitForFunction(() => !!(window as any).recognition);
  await page.evaluate(() => (window as any).recognition.onresult({ results: [[{ transcript: 'Call plumber tomorrow high priority status waiting' }]] }));
  await expect(page.getByRole('button', { name: /#1001 Call plumber/ })).toBeVisible({ timeout: 6000 });
  expect(state.getTickets()).toHaveLength(1);
  expect(state.getTickets()[0]).toMatchObject({ priority: 'High', status: 'Waiting' });
});
test('second voice tap preserves draft without saving', async ({ page }) => {
  const state = await mockApp(page); await mockVoice(page); await page.goto('./');
  await page.waitForFunction(() => !!(window as any).recognition);
  await page.evaluate(() => (window as any).recognition.onresult({ results: [[{ transcript: 'Order printer ink' }]] }));
  await page.getByRole('textbox', { name: 'Ticket title', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Ticket title', exact: true })).toHaveValue('Order printer ink');
  await page.waitForTimeout(3300);
  expect(state.getTickets()).toHaveLength(0);
});
test('failed save keeps the draft', async ({ page }) => {
  await mockApp(page); await page.route('**/rest/v1/personal_tickets*', async route => { if (route.request().method() === 'POST') await route.fulfill({ status: 503, json: { message: 'Temporarily unavailable' } }); else await route.fallback(); });
  await page.goto('./'); await page.getByRole('textbox', { name: 'Ticket title', exact: true }).fill('Keep my ticket');
  await page.getByRole('textbox', { name: 'Ticket title', exact: true }).press('Enter');
  await expect(page.getByRole('alert')).toContainText('Temporarily unavailable');
  await expect(page.getByRole('textbox', { name: 'Ticket title', exact: true })).toHaveValue('Keep my ticket');
});
test('upload, download, and remove a ticket attachment', async ({ page }) => {
  await mockApp(page); await page.goto('./');
  await page.getByRole('textbox', { name: 'Ticket title', exact: true }).fill('Invoice');
  await page.getByRole('textbox', { name: 'Ticket title', exact: true }).press('Enter');
  await page.getByRole('button', { name: /#1001 Invoice/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Upload files').setInputFiles({ name: 'receipt.txt', mimeType: 'text/plain', buffer: Buffer.from('Receipt contents') });
  await expect(dialog.getByText('receipt.txt', { exact: true })).toBeVisible();
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download receipt.txt', exact: true }).click();
  expect((await download).suggestedFilename()).toBe('receipt.txt');
  page.once('dialog', d => d.accept());
  await dialog.getByRole('button', { name: 'Delete receipt.txt', exact: true }).click();
  await expect(dialog.getByText('receipt.txt', { exact: true })).toHaveCount(0);
});
test('desktop and mobile display populated ticket details without overflow', async ({ page }) => {
  await mockApp(page); await page.goto('./');
  for (const title of ['Schedule car service', 'Renew home insurance', 'Replace kitchen tap']) {
    await page.getByRole('textbox', { name: 'Ticket title', exact: true }).fill(title);
    await page.getByRole('textbox', { name: 'Ticket title', exact: true }).press('Enter');
    await expect(page.getByRole('textbox', { name: 'Ticket title', exact: true })).toHaveValue('');
  }
  await page.screenshot({ path: 'test-results/desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: /#1001 Schedule car service/ }).click();
  const dialog = page.getByRole('dialog');
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/mobile-detail.png', fullPage: true });
});
test('typed content waits for Enter and rejects whitespace', async ({ page }) => {
  const state = await mockApp(page); await page.goto('./');
  const input = page.getByRole('textbox', { name: 'Ticket title', exact: true });
  await input.fill('   '); await input.press('Enter');
  await page.waitForTimeout(3200);
  expect(state.getTickets()).toHaveLength(0);
  await input.fill('Typed title');
  await page.waitForTimeout(3300);
  expect(state.getTickets()).toHaveLength(0);
  await input.press('Enter');
  await expect(page.getByRole('button', { name: /#1001 Typed title/ })).toBeVisible();
  expect(state.getTickets()).toHaveLength(1);
});
test('Enter while recording saves once and cancels the silence timer', async ({ page }) => {
  const state = await mockApp(page); await mockVoice(page); await page.goto('./');
  const input = page.getByRole('textbox', { name: 'Ticket title', exact: true });
  await page.waitForFunction(() => !!(window as any).recognition);
  await page.evaluate(() => (window as any).recognition.onresult({ results: [[{ transcript: 'Order new keyboard' }]] }));
  await input.press('Enter');
  await expect(page.getByRole('button', { name: /#1001 Order new keyboard/ })).toBeVisible();
  await page.waitForTimeout(3300);
  expect(state.getTickets()).toHaveLength(1);
});
test('inline controls save without opening details; only the title opens them', async ({ page }) => {
  const state = await mockApp(page); await page.goto('./');
  const input = page.getByRole('textbox', { name: 'Ticket title', exact: true });
  await input.fill('Inline editing'); await input.press('Enter');
  await page.getByLabel('Status for ticket 1001').selectOption('Waiting');
  await expect(page.getByLabel('Status for ticket 1001')).toHaveValue('Waiting');
  await page.getByLabel('Priority for ticket 1001').selectOption('Urgent');
  await expect(page.getByLabel('Priority for ticket 1001')).toHaveValue('Urgent');
  await page.locator('.ticket-row .number').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(state.getTickets()[0]).toMatchObject({ status: 'Waiting', priority: 'Urgent' });
  await page.getByRole('button', { name: /#1001 Inline editing/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});
test('failed inline update keeps the saved value and reports an error', async ({ page }) => {
  await mockApp(page); await page.goto('./');
  const input = page.getByRole('textbox', { name: 'Ticket title', exact: true });
  await input.fill('Retry update'); await input.press('Enter');
  await page.route('**/rest/v1/personal_tickets*', async route => { if (route.request().method() === 'PATCH') await route.fulfill({ status: 503, json: { message: 'Update unavailable' } }); else await route.fallback(); });
  await page.getByLabel('Status for ticket 1001').selectOption('Done');
  await expect(page.getByRole('alert')).toContainText('Update unavailable');
  await expect(page.getByLabel('Status for ticket 1001')).toHaveValue('Open');
});
test('empty microphone stops after three seconds without a banner or ticket', async ({ page }) => {
  const state = await mockApp(page); await mockVoice(page); await page.goto('./');
  await expect(page.locator('.composer')).toHaveClass(/is-listening/);
  await expect(page.locator('.composer')).not.toHaveClass(/is-listening/, { timeout: 4500 });
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.locator('.toast')).toHaveCount(0);
  expect(state.getTickets()).toHaveLength(0);
});
test('typing during recording cancels auto-save and keeps cursor clicks in typing mode', async ({ page }) => {
  const state = await mockApp(page); await mockVoice(page); await page.goto('./');
  const input = page.getByRole('textbox', { name: 'Ticket title', exact: true });
  await page.waitForFunction(() => !!(window as any).recognition);
  await page.evaluate(() => (window as any).recognition.onresult({ results: [[{ transcript: 'Spoken draft' }]] }));
  await input.fill('Edited draft');
  await input.click();
  await expect(page.locator('.composer')).not.toHaveClass(/is-listening/);
  await page.waitForTimeout(3500);
  expect(state.getTickets()).toHaveLength(0);
  await input.press('Enter');
  await expect(page.getByRole('button', { name: /#1001 Edited draft/ })).toBeVisible();
});
test('voice placement and drag order persist after reload', async ({ page }) => {
  const state = await mockApp(page); await mockVoice(page); await page.goto('./');
  const input = page.getByRole('textbox', { name: 'Ticket title', exact: true });
  const titles = page.locator('.ticket-title-button');
  for (const title of ['One', 'Two', 'Three', 'Four', 'Five']) {
    await input.fill(title);
    await input.press('Enter');
    await expect(input).toHaveValue('');
  }
  await expect(titles).toHaveText(['Five', 'Four', 'Three', 'Two', 'One']);
  const existingHigh = page.getByLabel('Priority for ticket 1002');
  await existingHigh.selectOption('High');
  await expect(existingHigh).toBeEnabled();
  const existingLow = page.getByLabel('Priority for ticket 1001');
  await existingLow.selectOption('Low');
  await expect(existingLow).toBeEnabled();

  for (const [title, priority] of [['Low task', 'Low'], ['Middle task', 'Medium'], ['Top task', 'High']]) {
    await input.press('Escape');
    await input.click();
    await page.waitForFunction(() => !!(window as any).recognition?.onresult);
    await page.evaluate(text => (window as any).recognition.onresult({ results: [[{ transcript: text }]] }), `${title} ${priority}.`);
    await input.press('Enter');
    await expect(titles.filter({ hasText: title })).toBeVisible();
    expect(state.getTickets().at(-1)).toMatchObject({ title, priority });
  }
  await expect(titles).toHaveText(['Top task', 'Five', 'Four', 'Three', 'Low task', 'Two', 'Middle task', 'One']);

  const titleBox = (await page.getByRole('button', { name: '#1008 Top task', exact: true }).boundingBox())!;
  const numberBox = (await page.locator('[data-ticket-id="1008"] .ticket-number').boundingBox())!;
  const destination = (await page.locator('[data-ticket-id="1001"]').boundingBox())!;
  const firstRow = page.locator('.ticket-row').first();
  await expect(page.getByRole('region', { name: 'Tickets', exact: true }).getByText(/^(Status|Priority)$/)).toHaveCount(0);
  expect((await firstRow.boundingBox())!.height).toBeLessThan(40);
  const titleWidths = await page.locator('.ticket-title').evaluateAll(cells => cells.map(cell => cell.getBoundingClientRect().width));
  expect(new Set(titleWidths).size).toBe(1);
  expect(titleWidths[0]).toBeLessThan(250);
  await page.mouse.move(titleBox.x + titleBox.width / 2, titleBox.y + titleBox.height / 2);
  await page.mouse.down();
  const destinationY = destination.y + destination.height / 2;
  await page.mouse.move(titleBox.x + titleBox.width / 2, destinationY, { steps: 5 });
  await page.mouse.up();
  await expect(titles.first()).toHaveText('Top task');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  const numberX = numberBox.x + numberBox.width / 2;
  await page.mouse.move(numberX, numberBox.y + numberBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(numberX, destinationY, { steps: 5 });
  await page.mouse.up();
  const reordered = ['Five', 'Four', 'Three', 'Low task', 'Two', 'Middle task', 'One', 'Top task'];
  await expect(titles).toHaveText(reordered);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  await expect(titles).toHaveText(reordered);
  await page.getByRole('button', { name: '#1008 Top task', exact: true }).press('ArrowUp');
  await expect(titles).toHaveText(['Five', 'Four', 'Three', 'Low task', 'Two', 'Middle task', 'Top task', 'One']);
});

test('desktop and Android share ticket order across browser storage', async ({ page, browser }) => {
  const shared = await mockApp(page);
  await page.goto('./');
  const input = page.getByRole('textbox', { name: 'Ticket title', exact: true });
  for (const title of ['First', 'Second', 'Third']) {
    await input.fill(title);
    await input.press('Enter');
    await expect(input).toHaveValue('');
  }

  const androidContext = await browser.newContext({ viewport: { width: 393, height: 851 }, userAgent: 'Android Chrome' });
  try {
    const phone = await androidContext.newPage();
    await shared.connect(phone);
    await phone.goto(page.url());
    await expect(phone.locator('.ticket-title-button')).toHaveText(['Third', 'Second', 'First']);
    await page.getByRole('button', { name: '#1001 First', exact: true }).press('ArrowUp');
    const reordered = ['Third', 'First', 'Second'];
    await expect(page.locator('.ticket-title-button')).toHaveText(reordered);
    await phone.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(phone.locator('.ticket-title-button')).toHaveText(reordered);

    await phone.getByRole('button', { name: '#1003 Third', exact: true }).press('ArrowDown');
    const phoneOrder = ['First', 'Third', 'Second'];
    await expect(phone.locator('.ticket-title-button')).toHaveText(phoneOrder);
    await page.reload();
    await expect(page.locator('.ticket-title-button')).toHaveText(phoneOrder);
  } finally {
    await androidContext.close();
  }
});

test('composer metadata is saved with a typed title', async ({ page }) => {
  const state = await mockApp(page); await page.goto('./');
  const composer = page.getByRole('region', { name: 'Add ticket', exact: true });
  await composer.getByRole('combobox', { name: 'Status', exact: true }).selectOption('Waiting');
  await composer.getByRole('combobox', { name: 'Priority', exact: true }).selectOption('Urgent');
  await expect(composer.getByLabel('Due date', { exact: true })).toHaveCount(0);
  await composer.getByLabel('Ticket title', { exact: true }).fill('Selected fields');
  await composer.getByLabel('Ticket title', { exact: true }).press('Enter');
  await expect(page.getByRole('button', { name: /#1001 Selected fields/ })).toBeVisible();
  expect(state.getTickets()[0]).toMatchObject({ status: 'Waiting', priority: 'Urgent' });
});

test('Android voice uses recognition without a second microphone and keeps default metadata', async ({ page }) => {
  const state = await mockApp(page); await mockVoice(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', { value: 'Android Chrome' });
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => { throw new Error('Second microphone must not be opened'); } });
  });
  await page.goto('./');
  const composer = page.getByRole('region', { name: 'Add ticket', exact: true });
  await expect(composer.locator('fieldset select')).toHaveCount(0);
  await page.waitForFunction(() => !!(window as any).recognition);
  await page.evaluate(() => {
    const recognition = (window as any).recognition;
    recognition.onstart();
    recognition.onresult({ results: [[{ transcript: 'Call mechanic' }]] });
    recognition.onend();
  });
  await expect(page.getByRole('button', { name: /#1001 Call mechanic/ })).toBeVisible({ timeout: 6000 });
  expect(state.getTickets()).toHaveLength(1);
  expect(state.getTickets()[0].priority).toBe('Medium');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('microphone permission errors are visible and preserve the draft', async ({ page }) => {
  const state = await mockApp(page); await mockVoice(page); await page.goto('./');
  await page.waitForFunction(() => !!(window as any).recognition);
  await page.evaluate(() => {
    const recognition = (window as any).recognition;
    recognition.onresult({ results: [[{ transcript: 'Keep spoken title' }]] });
    recognition.onerror({ error: 'not-allowed' });
  });
  await expect(page.getByRole('alert')).toContainText('Microphone access was denied');
  await expect(page.getByLabel('Ticket title', { exact: true })).toHaveValue('Keep spoken title');
  expect(state.getTickets()).toHaveLength(0);
});


test('Done is archived and Cancelled can still be found in active filters', async ({ page }) => {
  await mockApp(page); await page.goto('./');
  const input = page.getByLabel('Ticket title', { exact: true });
  for (const title of ['Open task', 'Finished task', 'Cancelled task', 'No status task']) {
    await input.fill(title); await input.press('Enter'); await expect(input).toHaveValue('');
  }
  await page.getByLabel('Status for ticket 1002').selectOption('Done');
  await expect(page.getByLabel('Status for ticket 1002')).toHaveValue('Done');
  await page.getByLabel('Status for ticket 1003').selectOption('Cancelled');
  await expect(page.getByLabel('Status for ticket 1003')).toHaveCount(0);
  await page.getByLabel('Status for ticket 1004').selectOption('');
  await expect(page.getByLabel('Status for ticket 1004')).toBeEnabled();
  await page.reload();
  await expect(page.locator('.ticket-title-button')).toHaveText(['No status task', 'Open task', 'Finished task']);
  await expect(page.locator('.tabs')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Archive', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(page.locator('.ticket-title-button')).toHaveText(['Finished task']);
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await page.getByLabel('Filter status').selectOption('Cancelled');
  await expect(page.locator('.ticket-title-button')).toHaveText(['Cancelled task']);
  await page.getByLabel('Filter status').selectOption('all');
  await expect(page.locator('.ticket-title-button')).toHaveCount(4);
});

 test('Android long press reveals editable fields, tap opens details, and scrolling cancels the hold', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 851 });
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Android Chrome' }));
  const state = await mockApp(page); await page.goto('./');
  const composer = page.getByRole('region', { name: 'Add ticket', exact: true });
  await expect(composer.getByLabel('Due date', { exact: true })).toHaveCount(0);
  await expect(composer.locator('fieldset select')).toHaveCount(0);
  const input = composer.getByLabel('Ticket title', { exact: true });
  await input.fill('Android task'); await input.press('Enter');
  const row = page.locator('.ticket-row');
  await expect(row).toBeVisible();
  const status = page.getByLabel('Status for ticket 1001');
  await expect(status).toBeHidden();
  const box = (await row.boundingBox())!;
  await page.mouse.move(box.x + 12, box.y + 15);
  await page.mouse.down(); await page.waitForTimeout(600); await page.mouse.up();
  await expect(status).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await status.selectOption('Waiting');
  await expect(status).toBeEnabled();
  await page.getByLabel('Priority for ticket 1001').selectOption('Urgent');
  await expect(page.getByLabel('Priority for ticket 1001')).toBeEnabled();
  expect(state.getTickets()[0]).toMatchObject({ status: 'Waiting', priority: 'Urgent' });
  await page.getByRole('button', { name: 'Hide fields' }).click();
  await expect(status).toBeHidden();
  await row.dispatchEvent('pointerdown', { isPrimary: true, button: 0, clientX: 25, clientY: 25 });
  await row.dispatchEvent('pointermove', { clientX: 25, clientY: 65 });
  await row.dispatchEvent('pointercancel');
  await page.waitForTimeout(600);
  await expect(status).toBeHidden();
  await row.locator('.number').click();
  await expect(page.getByRole('dialog')).toBeVisible();
 });


test('Android searches through ticket entry and Archive is selected through status', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Android Chrome' }));
  await mockApp(page); await mockVoice(page); await page.goto('./');
  const input = page.getByLabel('Ticket title', { exact: true });
  await expect(page.getByLabel('Find tickets')).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Ticket views' })).toHaveCount(0);
  await input.fill('Archived task'); await input.press('Enter');
  const title = page.getByRole('button', { name: '#1001 Archived task' });
  await expect(title).toBeVisible();
  expect(await page.locator('.ticket-row .number').textContent()).toBe('#1001  ');
  await expect(page.locator('.ticket-row .status-icon')).toBeHidden();
  await title.click();
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await page.getByRole('button', { name: 'Close ticket' }).click();
  await expect(title).toHaveCount(0);
  await page.getByLabel('Filter status').selectOption('archive');
  await expect(title).toBeVisible();
  await input.fill('Find absent'); await expect(title).toHaveCount(0);
  await input.fill('find Archived'); await expect(title).toBeVisible();
  await input.press('Enter'); await expect(title).toBeVisible();
  await input.press('Escape'); await expect(input).toHaveValue('');
  await page.getByLabel('Filter status').selectOption('');
  await expect(title).toHaveCount(0);
  await page.getByLabel('Filter status').selectOption('archive');
  await title.click();
  await page.getByRole('button', { name: 'Restore', exact: true }).click();
  await page.getByRole('button', { name: 'Close ticket' }).click();
  await page.getByLabel('Filter status').selectOption('');
  await expect(title).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/android-compact.png', fullPage: true });
});

for (const android of [false, true]) {
  test(`swipe and circle complete and archive tickets (${android ? 'Android' : 'desktop'})`, async ({ page }) => {
    if (android) {
      await page.setViewportSize({ width: 393, height: 851 });
      await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Android Chrome' }));
    }
    const state = await mockApp(page);
    await page.goto('./');
    const input = page.getByRole('textbox', { name: 'Ticket title', exact: true });
    for (const title of ['Already archived', 'Complete by circle', 'Complete by swipe', 'Still active']) {
      await input.fill(title);
      await input.press('Enter');
      await expect(input).toHaveValue('');
    }

    await page.getByRole('button', { name: '#1001 Already archived', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Archive', exact: true }).click();
    await dialog.getByRole('button', { name: 'Close ticket' }).click();
    const showCompleted = page.getByRole('checkbox', { name: 'Show completed' });
    await showCompleted.uncheck();
    await page.getByLabel('Filter status').selectOption('Open');
    const completionCircle = page.getByRole('button', { name: 'Mark ticket 1002 Done', exact: true });
    await expect(completionCircle).toBeEnabled();
    await expect(completionCircle).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(completionCircle.locator('svg')).toHaveCount(0);
    await completionCircle.click();
    await expect(showCompleted).toBeChecked();
    await expect(page.getByLabel('Filter status')).toHaveValue('');
    await expect(page.locator('.ticket-title-button')).toHaveText(['Still active', 'Complete by swipe', 'Complete by circle']);
    await expect(page.getByRole('button', { name: '#1002 Complete by circle', exact: true })).toHaveCSS('text-decoration-line', 'line-through');

    const swipeTitle = page.getByRole('button', { name: '#1003 Complete by swipe', exact: true });
    const box = (await swipeTitle.boundingBox())!;
    const x = box.x + box.width - 3;
    const y = box.y + box.height / 2;
    if (android) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      for (const offset of [15, 35, 60, 95]) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - offset, y }] });
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach();
    } else {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - 95, y, { steps: 6 });
      await page.mouse.up();
    }
    const mainOrder = ['Still active', 'Complete by swipe', 'Complete by circle'];
    await expect(page.locator('.ticket-title-button')).toHaveText(mainOrder);
    await expect(swipeTitle).toHaveCSS('text-decoration-line', 'line-through');
    await expect(page.getByLabel('Sort tickets')).toHaveCount(0);
    await expect(dialog).toHaveCount(0);
    expect(state.getTickets().slice(1)).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 1002, status: 'Done', archived: true }),
      expect.objectContaining({ id: 1003, status: 'Done', archived: true }),
    ]));

    await expect(showCompleted).toBeChecked();
    if (android) {
      const priorityBox = (await page.getByLabel('Filter priority').boundingBox())!;
      const completedBox = (await showCompleted.boundingBox())!;
      expect(completedBox.x).toBeGreaterThanOrEqual(priorityBox.x + priorityBox.width);
      expect(Math.abs(completedBox.y + completedBox.height / 2 - priorityBox.y - priorityBox.height / 2)).toBeLessThan(5);
    }
    await showCompleted.uncheck();
    await expect(page.locator('.ticket-title-button')).toHaveText(['Still active']);
    await page.reload();
    await expect(showCompleted).not.toBeChecked();
    await expect(page.locator('.ticket-title-button')).toHaveText(['Still active']);
    await showCompleted.check();
    await expect(page.locator('.ticket-title-button')).toHaveText(mainOrder);
    await showCompleted.uncheck();
    if (android) await page.getByLabel('Filter status').selectOption('archive');
    else await page.getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(page.locator('.ticket-title-button')).toHaveText(['Already archived', 'Complete by circle', 'Complete by swipe']);
    await expect(swipeTitle).toHaveCSS('text-decoration-line', 'line-through');
    await expect(page.getByRole('button', { name: 'Mark ticket 1003 Done', exact: true })).toHaveCount(0);
  });
}

test('the main list drops older completions at local midnight while Archive retains them', async ({ page }) => {
  const state = await mockApp(page, 0, 172800);
  await page.goto('./');
  const input = page.getByRole('textbox', { name: 'Ticket title', exact: true });
  for (const title of ['Older completion', 'Today completion', 'Still active']) {
    await input.fill(title);
    await input.press('Enter');
    await expect(input).toHaveValue('');
  }

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12);
  const beforeMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 58);
  Object.assign(state.getTickets()[0], { archived: true, status: 'Done', completed_at: yesterday.toISOString(), updated_at: today.toISOString() });
  Object.assign(state.getTickets()[1], { archived: true, status: 'Done', completed_at: today.toISOString() });

  await page.clock.install({ time: new Date(beforeMidnight.getTime() - 1000) });
  await page.clock.pauseAt(beforeMidnight);
  await page.reload();
  const titles = page.locator('.ticket-title-button');
  await expect(page.getByRole('checkbox', { name: 'Show completed' })).toBeChecked();
  await expect(titles).toHaveText(['Still active', 'Today completion']);
  await page.clock.fastForward(3000);
  await expect(titles).toHaveText(['Still active']);
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(titles).toHaveCount(2);
  await expect(titles.filter({ hasText: 'Older completion' })).toBeVisible();
  await expect(titles.filter({ hasText: 'Today completion' })).toBeVisible();
});

test('Android titles flow across lines beside the row controls', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 851 });
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Android Chrome' }));
  await mockApp(page); await page.goto('./');
  const input = page.getByLabel('Ticket title', { exact: true });
  for (const title of ['Fix the kitchen clock', 'Do swim reimbursement', 'Make appt for Aubree at UCI for 3 to 4 mos. with Dr. Cro']) {
    await input.fill(title); await input.press('Enter');
    await expect(page.locator('.ticket-title-button').filter({ hasText: title })).toBeVisible();
  }
  await page.evaluate(() => document.fonts.ready);
  const clock = page.getByRole('button', { name: '#1001 Fix the kitchen clock', exact: true });
  expect(await clock.evaluate(el => { const range = document.createRange(); range.selectNodeContents(el); return range.getClientRects().length; })).toBe(1);
  for (const width of [393, 360]) {
    await page.setViewportSize({ width, height: 851 });
    for (const row of await page.locator('.ticket-row').all()) {
      await expect(row.locator('.ticket-done')).toBeVisible();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.screenshot({ path: 'test-results/android-row-controls.png', fullPage: true });
  await clock.focus(); await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
});


test('existing dates are hidden in the list, details and comments', async ({ page }) => {
  const state = await mockApp(page); await page.goto('./');
  const input = page.getByRole('textbox', { name: 'Ticket title', exact: true });
  await input.fill('Existing task'); await input.press('Enter');
  const ticket = page.getByRole('button', { name: '#1001 Existing task', exact: true });
  await expect(ticket).toBeVisible();
  state.getTickets()[0].due_date = '2027-01-10';
  await page.reload();
  await expect(ticket).toBeVisible();
  await expect(page.getByText(/Due date|No date|Date, title/)).toHaveCount(0);
  await ticket.click();
  const detail = page.getByRole('dialog');
  await detail.getByLabel('Comment').fill('A comment');
  await detail.getByRole('button', { name: 'Add comment' }).click();
  await expect(detail.getByText('A comment', { exact: true })).toBeVisible();
  await expect(page.locator('input[type="date"], time')).toHaveCount(0);
  await expect(detail.getByText(/^Created/)).toHaveCount(0);
  expect(state.getTickets()[0].due_date).toBe('2027-01-10');
});

test('Android plus stops startup audio and opens a typed ticket form', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 851 });
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Android Chrome' }));
  const state = await mockApp(page); await mockVoice(page); await page.goto('./');
  const composer = page.getByRole('region', { name: 'Add ticket', exact: true });
  await page.waitForFunction(() => !!(window as any).recognition);
  await composer.getByRole('button', { name: 'Add ticket', exact: true }).click();
  await expect(composer.getByLabel('Due date', { exact: true })).toHaveCount(0);
  await expect(composer.getByRole('button', { name: 'Save ticket', exact: true })).toBeDisabled();
  await composer.getByLabel('Ticket title', { exact: true }).click();
  expect(await page.evaluate(() => (window as any).recognition.onresult)).toBeNull();
  await expect(composer).not.toHaveClass(/is-listening/);
  await composer.getByLabel('Ticket title', { exact: true }).fill('Typed Android ticket');
  await expect(composer.getByRole('button', { name: 'No date', exact: true })).toHaveCount(0);
  await composer.getByRole('button', { name: 'Save ticket', exact: true }).click();
  await expect(page.getByRole('button', { name: '#1001 Typed Android ticket', exact: true })).toBeVisible();
  await expect(composer.getByRole('button', { name: 'Save ticket', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});


test('voice auto-save honors trailing no date', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Android Chrome' }));
  const state = await mockApp(page); await mockVoice(page); await page.goto('./');
  await page.waitForFunction(() => !!(window as any).recognition);
  await page.evaluate(() => (window as any).recognition.onresult({ results: [[{ transcript: 'Call plumber no date.' }]] }));
  await expect(page.getByRole('button', { name: '#1001 Call plumber', exact: true })).toBeVisible({ timeout: 6000 });
  expect(state.getTickets()).toHaveLength(1);
  expect(state.getTickets()[0].due_date).toBeNull();
  await expect(page.getByText('No date', { exact: true })).toHaveCount(0);
});


test('desktop entry is compact with archive toggle and status deletion', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const state = await mockApp(page); await page.goto('./');
  const composer = page.getByRole('region', { name: 'Add ticket', exact: true });
  const input = composer.getByLabel('Ticket title', { exact: true });
  await input.fill('Delete from status'); await input.press('Enter');
  await expect(input).toHaveValue('');
  const box = (await composer.boundingBox())!;
  expect(box.y).toBeLessThan(15);
  expect(box.height).toBeLessThan(60);
  await expect(page.locator('.summary,.tabs')).toHaveCount(0);
  const archive = composer.getByRole('button', { name: 'Archive', exact: true });
  const completedBox = (await composer.getByText('Show completed', { exact: true }).boundingBox())!;
  const archiveBox = (await archive.boundingBox())!;
  expect(completedBox.x + completedBox.width).toBeLessThan(archiveBox.x);
  expect(Math.abs(completedBox.y - archiveBox.y)).toBeLessThan(8);
  await archive.click(); await expect(archive).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.ticket-row')).toHaveCount(0);
  await archive.click(); await expect(page.locator('.ticket-row')).toHaveCount(1);
  page.once('dialog', dialog => dialog.dismiss());
  await page.getByLabel('Status for ticket 1001', { exact: true }).selectOption('delete');
  await expect(page.locator('.ticket-row')).toHaveCount(1);
  await page.screenshot({ path: 'test-results/desktop-compact.png', fullPage: true });
  page.once('dialog', dialog => dialog.accept());
  await page.getByLabel('Status for ticket 1001', { exact: true }).selectOption('delete');
  await expect(page.locator('.ticket-row')).toHaveCount(0);
  expect(state.getTickets()).toHaveLength(0);
});


for (const android of [false, true]) {
  test(`Find command searches typed and spoken entry without creating tickets (${android ? 'Android' : 'desktop'})`, async ({ page }) => {
    if (android) {
      await page.setViewportSize({ width: 393, height: 851 });
      await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Android Chrome' }));
    }
    const state = await mockApp(page); await mockVoice(page); await page.goto('./');
    const input = page.getByLabel('Ticket title', { exact: true });
    for (const title of ['Call plumber tomorrow high priority', 'Try to find keys', 'Finder repair']) {
      await input.fill(title); await input.press('Enter'); await expect(input).toHaveValue('');
    }
    await expect(page.getByLabel('Find tickets')).toHaveCount(0);
    await input.fill('  FiNd   #1002');
    await expect(page.locator('.ticket-title-button')).toHaveText(['Try to find keys']);
    await input.press('Enter');
    expect(state.getTickets()).toHaveLength(3);
    await input.fill('Find'); await input.press('Enter');
    await expect(page.locator('.ticket-row')).toHaveCount(3);
    expect(state.getTickets()).toHaveLength(3);
    await input.press('Escape');
    await input.click();
    await page.waitForFunction(() => !!(window as any).recognition);
    await page.evaluate(() => (window as any).recognition.onresult({ results: [[{ transcript: 'Find plumber tomorrow high priority.' }]] }));
    await expect(page.locator('.composer')).not.toHaveClass(/is-listening/, { timeout: 6000 });
    await expect(input).toHaveValue('Find plumber tomorrow high priority');
    await expect(page.locator('.ticket-title-button')).toHaveText(['Call plumber tomorrow high priority']);
    expect(state.getTickets()).toHaveLength(3);
    await input.click();
    await page.evaluate(() => (window as any).recognition.onresult({ results: [[{ transcript: 'Find keys' }]] }));
    await input.press('Enter');
    await expect(input).toHaveValue('Find keys');
    await expect(page.locator('.ticket-title-button')).toHaveText(['Try to find keys']);
    expect(state.getTickets()).toHaveLength(3);
    await input.press('Escape');
    await expect(page.locator('.ticket-row')).toHaveCount(3);
  });
}
