import { generateChannelDraft, SUPPORTED_CHANNELS } from './generate.js';

function splitList(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * In-memory stand-in for the model gateway and AI review queue dependency.
 * Environment variables provide process defaults; per-request overrides are
 * accepted only for deterministic integration tests.
 */
export function createMockGateway(options = {}) {
  const envLatency = Number.isFinite(Number(process.env.MOCK_LATENCY_MS))
    ? Number(process.env.MOCK_LATENCY_MS)
    : 150;
  const envFailures = splitList(process.env.MOCK_FAIL_CHANNELS);
  const defaultLatency = Number.isFinite(options.latencyMs) ? options.latencyMs : envLatency;
  const defaultFailures = Array.isArray(options.failChannels) ? options.failChannels : envFailures;

  return {
    name: 'in-memory mock gateway (fixed latency)',
    supportedChannels: SUPPORTED_CHANNELS,
    async generate(request) {
      return generateChannelDraft({
        ...request,
        latencyMs: Number.isFinite(request.latencyMs) ? request.latencyMs : defaultLatency,
        failChannels: Array.isArray(request.failChannels) ? request.failChannels : defaultFailures
      });
    }
  };
}

export { SUPPORTED_CHANNELS, generateChannelDraft };
