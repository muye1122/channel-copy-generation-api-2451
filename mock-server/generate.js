const CHANNEL_META = Object.freeze({
  wechat_article: { label: 'WeChat Article', audience: 'member enterprises' },
  xiaohongshu: { label: 'XiaoHongShu Note', audience: 'curious professionals' },
  community: { label: 'Community Post', audience: 'space members' },
  notice: { label: 'Member Notice', audience: 'all member contacts' }
});

export const SUPPORTED_CHANNELS = Object.freeze(Object.keys(CHANNEL_META));

const SYNTHETIC_EVENT = 'Synthetic Industry Exchange Salon';
const SYNTHETIC_ORG = 'Fictional member enterprise';
const ASSEMBLER_COST_TEXT =
  'Cost wording is supplied by the assembler; this draft does not calculate any amount.';

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function eventLabel(input) {
  const manual = input.manual_inputs || input.manualInputs;
  if (typeof manual?.event_name === 'string' && manual.event_name.trim()) {
    return manual.event_name.trim();
  }
  if (input.event_id) return `${SYNTHETIC_EVENT} (record ${input.event_id})`;
  return SYNTHETIC_EVENT;
}

function openLine(tone) {
  return tone === 'casual' ? 'Quick update from the member space team.' : 'A note from the member space team.';
}

function closeLine(tone) {
  return tone === 'casual'
    ? 'See you at the space, and tell us what you think.'
    : 'We look forward to your participation and feedback.';
}

function composeDraft(input) {
  const { channel, tone, highlights, noticeType } = input;
  const meta = CHANNEL_META[channel];
  const label = eventLabel(input);
  const costText =
    typeof input.costText === 'string' && input.costText.trim() ? input.costText : ASSEMBLER_COST_TEXT;
  const points = highlights.map((item, index) => `${index + 1}. ${item}`);

  const bodies = {
    wechat_article: [
      openLine(tone),
      `${label} brings ${SYNTHETIC_ORG} and peers together around practical collaboration. This synthetic example shows how one set of highlights becomes a long-form member update.`,
      points.join('\n'),
      closeLine(tone)
    ],
    xiaohongshu: [
      `${label} is on the calendar. Three reasons to save a seat:`,
      points.join('\n'),
      'Short, scannable wording for a fictional social note. No real organization or person is referenced.'
    ],
    community: [
      openLine(tone),
      `Members can discuss ${label} in this thread. Highlights for the conversation:`,
      points.join('\n'),
      'Replies stay inside the member review queue until an operator clears them.'
    ],
    notice: [
      `Notice type: ${noticeType}.`,
      `${label} — please review the three points below at your convenience.`,
      points.join('\n'),
      closeLine(tone)
    ]
  };

  return {
    channel,
    channel_label: meta.label,
    audience: meta.audience,
    level: 'L2',
    tone,
    notice_type: channel === 'notice' ? noticeType : null,
    event_id: input.eventId ?? null,
    title: `${meta.label}: ${label}`,
    body: bodies[channel].join('\n\n'),
    highlights: [...highlights],
    source_label: SYNTHETIC_ORG,
    cost_text: costText,
    generated_by: 'mock-gateway/synthetic-templates',
    synthetic: true
  };
}

/**
 * Resolve after a fixed synthetic latency, then return one L2 draft.
 * When the channel is listed in failChannels the promise rejects; the caller
 * isolates that failure so sibling channels keep their drafts.
 */
export async function generateChannelDraft(input) {
  const latency = Number.isFinite(input.latencyMs) && input.latencyMs >= 0 ? input.latencyMs : 150;
  await delay(latency);

  const failures = Array.isArray(input.failChannels) ? input.failChannels : [];
  if (failures.includes(input.channel)) {
    const error = new Error(`Mock gateway rejected channel ${input.channel}`);
    error.code = 'MOCK_GATEWAY_ERROR';
    error.channel = input.channel;
    throw error;
  }

  return composeDraft(input);
}
