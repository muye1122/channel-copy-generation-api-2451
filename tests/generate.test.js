import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';

async function withServer(t, options = {}) {
  const server = createApp(options).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(resolve);
      })
  );
  return `http://127.0.0.1:${server.address().port}`;
}

function payload(overrides = {}) {
  return {
    event_id: 'EVT-SYN-2001',
    channels: ['wechat_article', 'xiaohongshu', 'community', 'notice'],
    highlights: ['Synthetic highlight one', 'Synthetic highlight two', 'Synthetic highlight three'],
    tone: 'formal',
    notice_type: 'event',
    ...overrides
  };
}

async function generate(base, body, headers = {}) {
  const response = await fetch(`${base}/api/ops/channel-copy/generate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body)
  });
  return { status: response.status, body: await response.json() };
}

async function readJson(base, pathname) {
  const response = await fetch(`${base}${pathname}`);
  return { status: response.status, body: await response.json() };
}

test('acceptance 1: four channels produce four drafts faster than four serial runs', async (t) => {
  const base = await withServer(t);
  const latency = 120;
  const started = Date.now();
  const created = await generate(base, payload(), { 'x-mock-latency-ms': String(latency) });
  const elapsed = Date.now() - started;

  assert.equal(created.status, 202);
  assert.equal(created.body.children.length, 4);
  assert.ok(elapsed < latency * 4, `elapsed ${elapsed}ms must be below serial sum ${latency * 4}ms`);

  const aggregation = await readJson(base, `/api/ops/jobs/${created.body.parent_job_id}`);
  assert.equal(aggregation.status, 200);
  assert.equal(aggregation.body.summary.total, 4);
  assert.equal(aggregation.body.summary.drafted, 4);
  assert.equal(aggregation.body.status, 'drafted');

  const queue = await readJson(base, '/api/ops/review-queue');
  assert.equal(queue.body.count, 4);
  assert.equal(new Set(queue.body.items.map((item) => item.draft_id)).size, 4);
  assert.ok(queue.body.items.every((item) => item.level === 'L2' && item.review_status === 'pending'));
});

test('acceptance 2: only XiaoHongShu fails, other three channels stay drafted', async (t) => {
  const base = await withServer(t);
  const created = await generate(base, payload(), {
    'x-mock-latency-ms': '20',
    'x-mock-fail-channels': 'xiaohongshu'
  });
  assert.equal(created.status, 202);

  const aggregation = await readJson(base, `/api/ops/jobs/${created.body.parent_job_id}`);
  assert.equal(aggregation.body.status, 'partially_drafted');
  assert.equal(aggregation.body.summary.drafted, 3);
  assert.equal(aggregation.body.summary.failed, 1);

  const failed = aggregation.body.children.find((child) => child.channel === 'xiaohongshu');
  assert.equal(failed.status, 'failed');
  assert.equal(
    aggregation.body.children.filter((child) => child.status === 'drafted').length,
    3
  );

  const queue = await readJson(base, '/api/ops/review-queue');
  assert.equal(queue.body.count, 3);
  assert.ok(!queue.body.items.some((item) => item.channel === 'xiaohongshu'));
});

test('acceptance 3: notice without notice_type returns 422', async (t) => {
  const base = await withServer(t);
  const body = payload();
  delete body.notice_type;
  const result = await generate(base, body);
  assert.equal(result.status, 422);
  assert.ok(
    result.body.details.some((detail) => detail.field === 'notice_type'),
    'notice_type validation detail must be present'
  );
});

test('acceptance 4: duplicate channels return 422', async (t) => {
  const base = await withServer(t);
  const result = await generate(base, payload({ channels: ['community', 'community'] }));
  assert.equal(result.status, 422);
  assert.ok(
    result.body.details.some((detail) => /duplicate/.test(detail.message)),
    'duplicate channel validation detail must be present'
  );
});

test('single channel creates one parent, one child and one draft', async (t) => {
  const base = await withServer(t);
  const created = await generate(base, payload({ channels: ['community'] }), {
    'x-mock-latency-ms': '5'
  });
  assert.equal(created.status, 202);
  const aggregation = await readJson(base, `/api/ops/jobs/${created.body.parent_job_id}`);
  assert.equal(aggregation.body.summary.drafted, 1);
  assert.equal(aggregation.body.children[0].channel, 'community');

  const usage = await readJson(base, '/api/ops/usage');
  assert.equal(usage.body.used_channels, 1);
});

test('daily cap is counted by number of channels', async (t) => {
  const base = await withServer(t, { dailyCap: 3 });
  const first = await generate(base, payload({ channels: ['wechat_article', 'community'] }), {
    'x-mock-latency-ms': '1'
  });
  assert.equal(first.status, 202);
  const second = await generate(base, payload({ channels: ['notice', 'xiaohongshu'] }), {
    'x-mock-latency-ms': '1'
  });
  assert.equal(second.status, 429);
  assert.equal(second.body.requested_channels, 2);
});

test('manual inputs are accepted and assembler cost wording is preserved', async (t) => {
  const base = await withServer(t);
  const body = payload({
    channels: ['wechat_article'],
    manual_inputs: { event_name: 'Synthetic Partner Briefing' },
    cost_text: 'Cost wording from the assembler is copied verbatim.'
  });
  delete body.event_id;
  delete body.notice_type;
  const created = await generate(base, body, { 'x-mock-latency-ms': '1' });
  assert.equal(created.status, 202);
  const queue = await readJson(base, '/api/ops/review-queue');
  assert.equal(queue.body.items[0].cost_text, 'Cost wording from the assembler is copied verbatim.');
  assert.match(queue.body.items[0].title, /Synthetic Partner Briefing/);
});

test('highlights must be exactly three items of at most 50 characters', async (t) => {
  const base = await withServer(t);
  const short = await generate(base, payload({ highlights: ['one', 'two'] }));
  assert.equal(short.status, 422);
  const long = await generate(base, payload({ highlights: ['x'.repeat(51), 'b', 'c'] }));
  assert.equal(long.status, 422);
});

test('OpenAPI document describes both endpoints and validation responses', async (t) => {
  const base = await withServer(t);
  const doc = await readJson(base, '/api/openapi.json');
  assert.equal(doc.status, 200);
  assert.ok(doc.body.paths['/api/ops/channel-copy/generate'].post);
  assert.ok(doc.body.paths['/api/ops/jobs/{parent_job_id}'].get);
  assert.equal(doc.body.openapi, '3.0.3');
});

test('unknown parent job returns 404', async (t) => {
  const base = await withServer(t);
  const missing = await readJson(base, '/api/ops/jobs/11111111-1111-4111-8111-111111111111');
  assert.equal(missing.status, 404);
});
