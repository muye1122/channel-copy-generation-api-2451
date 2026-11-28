import { test, expect, request } from '@playwright/test';

const ALL_CHANNELS = ['wechat_article', 'xiaohongshu', 'community', 'notice'];

async function selectChannels(page, channels) {
  for (const channel of ALL_CHANNELS) {
    const box = page.getByTestId(`channel-${channel}`);
    if (channels.includes(channel)) {
      await box.check();
    } else if (await box.isChecked()) {
      await box.uncheck();
    }
  }
}

test.describe('channel copy generation demo flow', () => {
  test('one draft per channel is generated and aggregated in the UI', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('request-form')).toBeVisible();

    await selectChannels(page, ALL_CHANNELS);
    await expect(page.getByTestId('notice-type')).toBeVisible();
    await page.getByTestId('generate').click();

    await expect(page.getByTestId('parent-job-id')).toBeVisible();
    await expect(page.getByTestId('job-status')).toHaveText('drafted');
    await expect(page.getByTestId('child-count')).toHaveText('4');
    await expect(page.getByTestId('child-row')).toHaveCount(4);
    await expect(page.getByTestId('draft-card')).toHaveCount(4);
    await expect(page.getByTestId('usage')).toContainText('Daily channels used: 4/');
  });

  test('a failing XiaoHongShu channel does not block the other three drafts', async ({ page }) => {
    await page.goto('/');
    await selectChannels(page, ALL_CHANNELS);
    await page.getByTestId('simulate-failure').check();
    await page.getByTestId('generate').click();

    await expect(page.getByTestId('job-status')).toHaveText('partially_drafted');
    const failedRow = page.getByTestId('child-row').filter({ hasText: 'xiaohongshu' });
    await expect(failedRow).toContainText('failed');
    await expect(page.getByTestId('draft-card')).toHaveCount(3);
  });

  test('notice without notice_type is rejected with a visible validation message', async ({ page }) => {
    await page.goto('/');
    await selectChannels(page, ['notice']);
    await page.getByTestId('notice-type').fill('');
    await page.getByTestId('generate').click();

    await expect(page.getByTestId('error')).toContainText('notice_type');
    await expect(page.getByTestId('parent-job-id')).toHaveCount(0);
  });

  test('duplicate channels are rejected by the API with 422', async ({ baseURL }) => {
    const api = await request.newContext({ baseURL });
    const response = await api.post('/api/ops/channel-copy/generate', {
      headers: { 'x-mock-latency-ms': '1' },
      data: {
        event_id: 'EVT-SYN-3001',
        channels: ['community', 'community'],
        highlights: ['Synthetic one', 'Synthetic two', 'Synthetic three'],
        tone: 'casual'
      }
    });
    expect(response.status()).toBe(422);
    const body = await response.json();
    expect(body.error).toBe('validation_failed');
    expect(JSON.stringify(body.details)).toContain('duplicate');
  });
});
