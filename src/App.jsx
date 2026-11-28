import React, { useCallback, useEffect, useState } from 'react';

const CHANNELS = [
  { value: 'wechat_article', label: 'WeChat Article' },
  { value: 'xiaohongshu', label: 'XiaoHongShu Note' },
  { value: 'community', label: 'Community Post' },
  { value: 'notice', label: 'Member Notice' }
];

const INITIAL_HIGHLIGHTS = [
  'Synthetic salon opens member registration',
  'Fictional firms share collaboration cases',
  'Review queue keeps drafts private until cleared'
];

function App() {
  const [channels, setChannels] = useState(['wechat_article']);
  const [highlights, setHighlights] = useState(INITIAL_HIGHLIGHTS);
  const [tone, setTone] = useState('formal');
  const [noticeType, setNoticeType] = useState('event');
  const [sourceMode, setSourceMode] = useState('event');
  const [eventId, setEventId] = useState('EVT-SYN-1001');
  const [manualName, setManualName] = useState('Synthetic Industry Exchange Salon');
  const [costText, setCostText] = useState('Cost wording is supplied by the assembler.');
  const [simulateFailure, setSimulateFailure] = useState(false);
  const [latency, setLatency] = useState(120);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [job, setJob] = useState(null);
  const [draftItems, setDraftItems] = useState([]);
  const [usage, setUsage] = useState(null);

  const loadUsage = useCallback(async () => {
    try {
      const response = await fetch('/api/ops/usage');
      if (response.ok) setUsage(await response.json());
    } catch {
      setUsage(null);
    }
  }, []);

  useEffect(() => {
    loadUsage();
  }, [loadUsage]);

  function toggleChannel(value) {
    setChannels((current) =>
      current.includes(value) ? current.filter((item) => item !== value) : [...current, value]
    );
  }

  function updateHighlight(index, value) {
    setHighlights((current) => current.map((item, i) => (i === index ? value : item)));
  }

  async function submit(event) {
    event.preventDefault();
    setError('');
    setResult(null);
    setJob(null);
    setDraftItems([]);
    setLoading(true);
    const payload = {
      channels,
      highlights,
      tone,
      ...(sourceMode === 'event' ? { event_id: eventId } : { manual_inputs: { event_name: manualName } }),
      ...(channels.includes('notice') ? { notice_type: noticeType } : {}),
      ...(costText.trim() ? { cost_text: costText } : {})
    };
    const headers = { 'Content-Type': 'application/json', 'x-mock-latency-ms': String(latency) };
    if (simulateFailure) headers['x-mock-fail-channels'] = 'xiaohongshu';
    try {
      const response = await fetch('/api/ops/channel-copy/generate', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload)
      });
      const data = await response.json();
      if (!response.ok) {
        const lines = (data.details || []).map((item) => `${item.field}: ${item.message}`);
        setError(lines.length ? lines.join(' | ') : data.error || 'Request rejected');
        return;
      }
      setResult(data);
      const jobResponse = await fetch(`/api/ops/jobs/${data.parent_job_id}`);
      if (jobResponse.ok) setJob(await jobResponse.json());
      const queueResponse = await fetch('/api/ops/review-queue');
      if (queueResponse.ok) {
        const queue = await queueResponse.json();
        setDraftItems(queue.items.filter((item) => item.parent_job_id === data.parent_job_id));
      }
      await loadUsage();
    } catch (reason) {
      setError(String(reason));
    } finally {
      setLoading(false);
    }
  }

  const drafts = draftItems;

  return (
    <div className="page">
      <header className="topbar">
        <div>
          <h1>Channel Copy Generation API</h1>
          <p className="subtitle">One draft set, parallel channel batch, aggregated review queue.</p>
        </div>
        <span className="badge">Review queue only · no publish or send controls</span>
      </header>

      <main className="layout">
        <section className="panel">
          <h2>Generation request</h2>
          <form onSubmit={submit} data-testid="request-form">
            <fieldset>
              <legend>Channels ({channels.length}/4)</legend>
              <div className="chips">
                {CHANNELS.map((channel) => (
                  <label key={channel.value} className={`chip ${channels.includes(channel.value) ? 'on' : ''}`}>
                    <input
                      type="checkbox"
                      checked={channels.includes(channel.value)}
                      onChange={() => toggleChannel(channel.value)}
                      data-testid={`channel-${channel.value}`}
                    />
                    {channel.label}
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset>
              <legend>Highlights (exactly 3, at most 50 characters)</legend>
              {highlights.map((value, index) => (
                <label className="field" key={index}>
                  <span>Highlight {index + 1}</span>
                  <input
                    value={value}
                    onChange={(event) => updateHighlight(index, event.target.value)}
                    data-testid={`highlight-${index + 1}`}
                  />
                </label>
              ))}
            </fieldset>

            <fieldset>
              <legend>Tone</legend>
              <div className="chips">
                {['formal', 'casual'].map((value) => (
                  <label key={value} className={`chip ${tone === value ? 'on' : ''}`}>
                    <input
                      type="radio"
                      name="tone"
                      checked={tone === value}
                      onChange={() => setTone(value)}
                      data-testid={`tone-${value}`}
                    />
                    {value}
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset>
              <legend>Source</legend>
              <div className="chips">
                <label className={`chip ${sourceMode === 'event' ? 'on' : ''}`}>
                  <input
                    type="radio"
                    name="source"
                    checked={sourceMode === 'event'}
                    onChange={() => setSourceMode('event')}
                  />
                  Event record
                </label>
                <label className={`chip ${sourceMode === 'manual' ? 'on' : ''}`}>
                  <input
                    type="radio"
                    name="source"
                    checked={sourceMode === 'manual'}
                    onChange={() => setSourceMode('manual')}
                  />
                  Manual inputs
                </label>
              </div>
              {sourceMode === 'event' ? (
                <label className="field">
                  <span>Event id</span>
                  <input value={eventId} onChange={(event) => setEventId(event.target.value)} data-testid="event-id" />
                </label>
              ) : (
                <label className="field">
                  <span>Event name (synthetic)</span>
                  <input value={manualName} onChange={(event) => setManualName(event.target.value)} data-testid="manual-name" />
                </label>
              )}
            </fieldset>

            {channels.includes('notice') && (
              <label className="field">
                <span>Notice type</span>
                <input value={noticeType} onChange={(event) => setNoticeType(event.target.value)} data-testid="notice-type" />
              </label>
            )}

            <label className="field">
              <span>Cost wording from assembler</span>
              <input value={costText} onChange={(event) => setCostText(event.target.value)} data-testid="cost-text" />
            </label>

            <fieldset>
              <legend>Mock gateway controls</legend>
              <label className="field">
                <span>Fixed latency (ms): {latency}</span>
                <input
                  type="number"
                  min="0"
                  max="2000"
                  value={latency}
                  onChange={(event) => setLatency(Number(event.target.value))}
                  data-testid="latency"
                />
              </label>
              <label className="checkbox-line">
                <input
                  type="checkbox"
                  checked={simulateFailure}
                  onChange={(event) => setSimulateFailure(event.target.checked)}
                  data-testid="simulate-failure"
                />
                Make XiaoHongShu fail in the mock gateway
              </label>
            </fieldset>

            <button type="submit" disabled={loading || channels.length === 0} data-testid="generate">
              {loading ? 'Generating…' : 'Generate drafts'}
            </button>
          </form>
        </section>

        <section className="panel results">
          <div className="result-head">
            <h2>Batch result</h2>
            <span className="usage" data-testid="usage">
              {usage ? `Daily channels used: ${usage.used_channels}/${usage.daily_cap}` : 'Usage unavailable'}
            </span>
          </div>

          {error && <div className="alert" data-testid="error">{error}</div>}

          {result && (
            <div className="result-block">
              <p>
                Parent job: <code data-testid="parent-job-id">{result.parent_job_id}</code>
              </p>
              <p>
                Children created: <strong data-testid="child-count">{result.children.length}</strong>
              </p>
            </div>
          )}

          {job && (
            <div className="result-block">
              <h3>Aggregated status</h3>
              <p>
                Status: <strong data-testid="job-status">{job.status}</strong> · Drafted{' '}
                {job.summary.drafted}/{job.summary.total} · Failed {job.summary.failed}
              </p>
              <table data-testid="children">
                <thead>
                  <tr>
                    <th>Channel</th>
                    <th>Job</th>
                    <th>Status</th>
                    <th>Draft</th>
                  </tr>
                </thead>
                <tbody>
                  {job.children.map((child) => (
                    <tr key={child.job_id} data-testid="child-row" data-channel={child.channel}>
                      <td>{child.channel}</td>
                      <td><code>{child.job_id.slice(0, 8)}</code></td>
                      <td><span className={`status ${child.status}`}>{child.status}</span></td>
                      <td>{child.draft_id ? child.draft_id.slice(0, 8) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {drafts.length > 0 && (
            <div className="result-block" data-testid="drafts">
              <h3>L2 drafts · pending review</h3>
              {drafts.map((draft) => (
                <article className="draft" key={draft.draft_id} data-testid="draft-card">
                  <h4>{draft.channel_label}</h4>
                  <p>Draft id: <code>{draft.draft_id.slice(0, 8)}</code></p>
                  <p>Review status: <strong>{draft.review_status}</strong></p>
                  <p className="draft-title">{draft.title}</p>
                  <p className="cost">Cost wording: {draft.cost_text}</p>
                </article>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}

export default App;
