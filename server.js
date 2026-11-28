import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMockGateway, SUPPORTED_CHANNELS } from './mock-server/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const TONES = new Set(['formal', 'casual']);
const CHANNEL_SET = new Set(SUPPORTED_CHANNELS);

function timestamp() {
  return new Date().toISOString();
}

function dayKey() {
  return new Date().toISOString().slice(0, 10);
}

function headerLatency(req) {
  const raw = req.get('x-mock-latency-ms');
  if (raw === undefined) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

function headerFailures(req) {
  const raw = req.get('x-mock-fail-channels');
  if (!raw) return undefined;
  return raw.split(',').map((item) => item.trim()).filter(Boolean);
}

function validate(body) {
  const details = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return [{ field: 'body', message: 'Request body must be an object.' }];
  }

  const hasEventId = typeof body.event_id === 'string' && body.event_id.trim().length > 0;
  const hasManual =
    body.manual_inputs !== null &&
    typeof body.manual_inputs === 'object' &&
    !Array.isArray(body.manual_inputs) &&
    Object.keys(body.manual_inputs).length > 0;
  if (!hasEventId && !hasManual) {
    details.push({ field: 'event_id/manual_inputs', message: 'Provide event_id or manual_inputs.' });
  }

  const channels = body.channels;
  if (!Array.isArray(channels) || channels.length < 1 || channels.length > 4) {
    details.push({ field: 'channels', message: 'channels must be an array of 1 to 4 items.' });
  } else {
    const invalid = channels.filter((item) => typeof item !== 'string' || !CHANNEL_SET.has(item));
    if (invalid.length) {
      details.push({
        field: 'channels',
        message: `channels values must be one of ${SUPPORTED_CHANNELS.join(', ')}.`
      });
    }
    if (new Set(channels).size !== channels.length) {
      details.push({ field: 'channels', message: 'channels must not contain duplicate items.' });
    }
  }

  const highlights = body.highlights;
  if (!Array.isArray(highlights) || highlights.length !== 3) {
    details.push({ field: 'highlights', message: 'highlights must contain exactly 3 items.' });
  } else {
    highlights.forEach((item, index) => {
      if (typeof item !== 'string' || [...item.trim()].length === 0 || [...item.trim()].length > 50) {
        details.push({
          field: `highlights[${index}]`,
          message: 'each highlight must be a non-empty string of at most 50 characters.'
        });
      }
    });
  }

  if (!TONES.has(body.tone)) {
    details.push({ field: 'tone', message: 'tone must be formal or casual.' });
  }

  const wantsNotice = Array.isArray(channels) && channels.includes('notice');
  if (wantsNotice) {
    if (typeof body.notice_type !== 'string' || body.notice_type.trim().length === 0) {
      details.push({ field: 'notice_type', message: 'notice_type is required when channels includes notice.' });
    }
  } else if (body.notice_type !== undefined && typeof body.notice_type !== 'string') {
    details.push({ field: 'notice_type', message: 'notice_type must be a string when provided.' });
  }

  if (body.cost_text !== undefined && typeof body.cost_text !== 'string') {
    details.push({ field: 'cost_text', message: 'cost_text must be a string when supplied by the assembler.' });
  }

  return details;
}

function openApiDocument() {
  return {
    openapi: '3.0.3',
    info: {
      title: 'Channel Copy Generation API',
      version: '1.0.0',
      description:
        'Single-channel and one-draft multi-channel parallel copy generation. Drafts enter the review queue only; there are no publish or send parameters.'
    },
    servers: [{ url: '/' }],
    paths: {
      '/api/ops/channel-copy/generate': {
        post: {
          summary: 'Create a parent job and one child job per channel',
          description:
            'Child jobs run the shared generation pipeline in parallel. One failing channel does not affect its siblings.',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/GenerateRequest' }
              }
            }
          },
          responses: {
            202: {
              description: 'Accepted; parent and child jobs created',
              content: {
                'application/json': { schema: { $ref: '#/components/schemas/GenerateResponse' } }
              }
            },
            422: { description: 'Validation failed' },
            429: { description: 'Daily channel cap exceeded' }
          }
        }
      },
      '/api/ops/jobs/{parent_job_id}': {
        get: {
          summary: 'Aggregate child job statuses and draft ids',
          parameters: [
            {
              name: 'parent_job_id',
              in: 'path',
              required: true,
              schema: { type: 'string', format: 'uuid' }
            }
          ],
          responses: {
            200: {
              description: 'Aggregated parent job',
              content: {
                'application/json': { schema: { $ref: '#/components/schemas/AggregatedJob' } }
              }
            },
            404: { description: 'Parent job not found' }
          }
        }
      },
      '/api/ops/review-queue': {
        get: {
          summary: 'List drafts waiting in the review queue',
          responses: { 200: { description: 'Review queue snapshot' } }
        }
      },
      '/api/ops/usage': {
        get: {
          summary: 'Daily usage counted by number of channels',
          responses: { 200: { description: 'Usage snapshot' } }
        }
      },
      '/api/health': {
        get: { summary: 'Health probe', responses: { 200: { description: 'OK' } } }
      }
    },
    components: {
      schemas: {
        GenerateRequest: {
          type: 'object',
          required: ['channels', 'highlights', 'tone'],
          properties: {
            event_id: { type: 'string', description: 'Event record identifier; alternative to manual_inputs' },
            manual_inputs: {
              type: 'object',
              description: 'Synthetic manual fields; alternative to event_id',
              properties: { event_name: { type: 'string' }, audience: { type: 'string' } }
            },
            channels: {
              type: 'array',
              minItems: 1,
              maxItems: 4,
              uniqueItems: true,
              items: { type: 'string', enum: SUPPORTED_CHANNELS }
            },
            highlights: {
              type: 'array',
              minItems: 3,
              maxItems: 3,
              items: { type: 'string', maxLength: 50 }
            },
            tone: { type: 'string', enum: ['formal', 'casual'] },
            notice_type: { type: 'string', description: 'Required when channels includes notice' },
            cost_text: { type: 'string', description: 'Assembler-supplied wording; never computed by AI' }
          }
        },
        GenerateResponse: {
          type: 'object',
          properties: {
            parent_job_id: { type: 'string', format: 'uuid' },
            children: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  channel: { type: 'string' },
                  job_id: { type: 'string', format: 'uuid' }
                }
              }
            }
          }
        },
        AggregatedJob: {
          type: 'object',
          properties: {
            parent_job_id: { type: 'string', format: 'uuid' },
            status: { type: 'string', enum: ['running', 'drafted', 'partially_drafted', 'failed'] },
            summary: { type: 'object' },
            children: { type: 'array' },
            created_at: { type: 'string', format: 'date-time' },
            updated_at: { type: 'string', format: 'date-time' }
          }
        }
      }
    }
  };
}

/**
 * Build the Express application with an in-memory data layer.
 * All stores live in this closure; no external service is contacted.
 */
export function createApp(options = {}) {
  const app = express();
  const gateway = options.gateway || createMockGateway();
  const dailyCap = Number.isFinite(options.dailyCap) ? options.dailyCap : Number(process.env.DAILY_CHANNEL_CAP || 100);

  const jobs = new Map();
  const drafts = new Map();
  const reviewQueue = [];
  const dailyUsage = new Map();

  app.locals.stores = { jobs, drafts, reviewQueue, dailyUsage };

  app.use(express.json({ limit: '128kb' }));

  function aggregate(parentId) {
    const parent = jobs.get(parentId);
    if (!parent || parent.kind !== 'parent') return null;
    const children = parent.child_ids.map((id) => jobs.get(id)).filter(Boolean);
    const summary = { total: children.length, drafted: 0, failed: 0, running: 0 };
    children.forEach((child) => {
      summary[child.status] = (summary[child.status] || 0) + 1;
    });
    let status = 'running';
    if (children.length > 0 && summary.drafted === children.length) status = 'drafted';
    else if (children.length > 0 && summary.failed === children.length) status = 'failed';
    else if (summary.failed > 0 && summary.drafted + summary.failed === children.length) {
      status = 'partially_drafted';
    }
    return {
      parent_job_id: parentId,
      status,
      summary,
      children: children.map((child) => ({
        channel: child.channel,
        job_id: child.id,
        status: child.status,
        draft_id: child.draft_id,
        error: child.error,
        created_at: child.created_at,
        updated_at: child.updated_at
      })),
      created_at: parent.created_at,
      updated_at: parent.updated_at
    };
  }

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'channel-copy-generation-api', gateway: gateway.name });
  });

  app.get('/api/openapi.json', (_req, res) => {
    res.json(openApiDocument());
  });

  app.post('/api/ops/channel-copy/generate', async (req, res) => {
    const details = validate(req.body);
    if (details.length) {
      return res.status(422).json({ error: 'validation_failed', details });
    }

    const channels = req.body.channels;
    const key = dayKey();
    const used = dailyUsage.get(key) || 0;
    if (used + channels.length > dailyCap) {
      return res.status(429).json({
        error: 'daily_cap_exceeded',
        message: 'Daily generation cap counted by number of channels has been reached.',
        daily_cap: dailyCap,
        used_today: used,
        requested_channels: channels.length
      });
    }

    const now = timestamp();
    const parentId = crypto.randomUUID();
    const children = channels.map((channel) => ({
      id: crypto.randomUUID(),
      channel,
      status: 'running',
      draft_id: null,
      error: null,
      created_at: now,
      updated_at: now
    }));

    jobs.set(parentId, {
      id: parentId,
      kind: 'parent',
      status: 'running',
      child_ids: children.map((child) => child.id),
      created_at: now,
      updated_at: now
    });
    children.forEach((child) => jobs.set(child.id, { ...child, kind: 'child', parent_id: parentId }));
    dailyUsage.set(key, used + channels.length);

    const latencyMs = headerLatency(req);
    const failChannels = headerFailures(req);

    await Promise.all(
      children.map(async (child) => {
        try {
          const generated = await gateway.generate({
            channel: child.channel,
            highlights: req.body.highlights,
            tone: req.body.tone,
            noticeType: req.body.notice_type || null,
            eventId: req.body.event_id || null,
            manualInputs: req.body.manual_inputs || null,
            costText: req.body.cost_text,
            latencyMs,
            failChannels
          });
          const draftId = crypto.randomUUID();
          drafts.set(draftId, {
            ...generated,
            draft_id: draftId,
            parent_job_id: parentId,
            job_id: child.id,
            review_status: 'pending',
            created_at: timestamp()
          });
          reviewQueue.push(draftId);
          jobs.set(child.id, {
            ...jobs.get(child.id),
            status: 'drafted',
            draft_id: draftId,
            updated_at: timestamp()
          });
        } catch (error) {
          jobs.set(child.id, {
            ...jobs.get(child.id),
            status: 'failed',
            error: error.message,
            updated_at: timestamp()
          });
        }
      })
    );

    const final = aggregate(parentId);
    jobs.set(parentId, { ...jobs.get(parentId), status: final.status, updated_at: timestamp() });

    return res.status(202).json({
      parent_job_id: parentId,
      children: children.map((child) => ({ channel: child.channel, job_id: child.id }))
    });
  });

  app.get('/api/ops/jobs/:parent_job_id', (req, res) => {
    const result = aggregate(req.params.parent_job_id);
    if (!result) return res.status(404).json({ error: 'job_not_found' });
    return res.json(result);
  });

  app.get('/api/ops/review-queue', (_req, res) => {
    const items = reviewQueue.map((id) => drafts.get(id)).filter(Boolean);
    return res.json({ count: items.length, items });
  });

  app.get('/api/ops/usage', (_req, res) => {
    return res.json({ date: dayKey(), used_channels: dailyUsage.get(dayKey()) || 0, daily_cap: dailyCap });
  });

  app.use('/api', (_req, res) => res.status(404).json({ error: 'not_found' }));

  app.use((error, _req, res, _next) => {
    if (error instanceof SyntaxError && 'body' in error) {
      return res.status(422).json({ error: 'validation_failed', details: [{ field: 'body', message: 'Malformed JSON.' }] });
    }
    return res.status(500).json({ error: 'internal_error' });
  });

  const distDir = path.join(here, 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => res.sendFile(path.join(distDir, 'index.html')));
  }

  return app;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  const app = createApp();
  app.listen(port, '127.0.0.1', () => {
    console.log(`channel-copy-generation-api listening on http://127.0.0.1:${port}`);
  });
}
