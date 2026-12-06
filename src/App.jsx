import React, { useEffect, useMemo, useState } from 'react'
import { api } from './api'

const tabs = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'schedule', label: 'Roster' },
  { id: 'drivers', label: 'Drivers' },
  { id: 'audit', label: 'Audit' },
  { id: 'agent', label: 'Agent' },
]

function groupBy(list, keyFn) {
  return list.reduce((acc, item) => {
    const key = keyFn(item)
    acc[key] = acc[key] || []
    acc[key].push(item)
    return acc
  }, {})
}

function pct(value, max) {
  if (!max) return 0
  return Math.max(4, Math.min(100, (value / max) * 100))
}

export default function App() {
  const [activeTab, setActiveTab] = useState('dashboard')
  const [state, setState] = useState({ drivers: [], slots: [], history: [], schedule_runs: [] })
  const [latest, setLatest] = useState(null)
  const [agentGoal, setAgentGoal] = useState('Make the roster fairer and reduce fatigue risk while keeping earnings balanced.')
  const [agentResponse, setAgentResponse] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function refresh() {
    const [s, l] = await Promise.all([api('/api/state'), api('/api/latest')])
    setState(s)
    setLatest(l)
  }

  useEffect(() => {
    refresh().catch((e) => setError(e.message))
  }, [])

  const slotsByDay = useMemo(() => groupBy(state.slots || [], (s) => s.date), [state.slots])
  const driverMap = useMemo(() => Object.fromEntries((state.drivers || []).map((d) => [d.id, d])), [state.drivers])
  const assignments = latest?.assignments || []
  const assignmentMap = useMemo(() => Object.fromEntries(assignments.map((a) => [a.slot_id, a.driver_id])), [assignments])
  const metrics = latest?.audit || latest?.metrics || {}

  async function seed() {
    setBusy(true)
    setError('')
    try {
      await api('/api/seed', { method: 'POST' })
      await refresh()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  async function generate() {
    setBusy(true)
    setError('')
    try {
      const run = await api('/api/generate', {
        method: 'POST',
        body: JSON.stringify({
          goal: 'Generate a fair, fatigue-aware roster with balanced earnings.',
          days: 7,
          fairness_weight: 1.0,
          fatigue_weight: 1.2,
          earnings_weight: 0.9,
          night_limit_per_driver: 2,
        }),
      })
      setLatest(run)
      await refresh()
      setActiveTab('schedule')
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  async function runAgent() {
    setBusy(true)
    setError('')
    try {
      const res = await api('/api/agent/plan', {
        method: 'POST',
        body: JSON.stringify({ goal: agentGoal }),
      })
      setAgentResponse(res)
      setLatest({ assignments: res.result.assignments, audit: res.result.audit, metrics: res.result.metrics, status: res.result.status })
      await refresh()
      setActiveTab('agent')
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  const summaryCards = [
    { label: 'Drivers', value: state.drivers.length },
    { label: 'Shifts', value: state.slots.length },
    { label: 'History rows', value: state.history.length },
    { label: 'Latest status', value: latest?.status || 'none' },
  ]

  return (
    <div className="app-shell">
      <header className="hero">
        <div>
          <p className="eyebrow">Memory-powered scheduling copilot</p>
          <h1>Fair & Fatigue-Aware Driver Shift Scheduling Optimizer</h1>
          <p className="hero-copy">
            A full-stack roster optimizer that balances fairness, fatigue, and earnings while remembering past scheduling decisions with Cognee.
          </p>
        </div>
        <div className="hero-actions">
          <button onClick={seed} disabled={busy}>Seed synthetic data</button>
          <button onClick={generate} disabled={busy}>Generate roster</button>
          <button className="secondary" onClick={runAgent} disabled={busy}>Run agent</button>
        </div>
      </header>

      <nav className="tabs">
        {tabs.map((tab) => (
          <button key={tab.id} className={activeTab === tab.id ? 'tab active' : 'tab'} onClick={() => setActiveTab(tab.id)}>
            {tab.label}
          </button>
        ))}
      </nav>

      {error ? <div className="error">{error}</div> : null}

      <section className="grid stats-grid">
        {summaryCards.map((card) => (
          <article className="card stat-card" key={card.label}>
            <span>{card.label}</span>
            <strong>{card.value}</strong>
          </article>
        ))}
      </section>

      {activeTab === 'dashboard' && (
        <section className="grid two-col">
          <article className="card">
            <h2>Optimization snapshot</h2>
            <div className="metric-list">
              <Metric label="Earnings Gini" value={metrics.gini_earnings ?? latest?.metrics?.gini_earnings ?? '—'} />
              <Metric label="Average fatigue" value={metrics.avg_driver_fatigue ?? metrics.avg_fatigue ?? latest?.metrics?.avg_fatigue ?? '—'} />
              <Metric label="Rest flags" value={metrics.rest_flags ?? 0} />
              <Metric label="Night shifts" value={metrics.night_shift_total ?? metrics.night_shifts ?? 0} />
            </div>
          </article>

          <article className="card">
            <h2>What Cognee remembers</h2>
            <ul className="bullets">
              <li>Prior roster summaries and fairness outcomes</li>
              <li>Manager overrides and their reasons</li>
              <li>Fatigue issues and repeated night-shift pressure</li>
              <li>Policy snippets and constraint preferences</li>
            </ul>
          </article>
        </section>
      )}

      {activeTab === 'schedule' && (
        <section className="card">
          <div className="section-head">
            <h2>Weekly roster</h2>
            <p>Each card shows the assigned driver for every shift slot.</p>
          </div>
          <div className="schedule-board">
            {Object.entries(slotsByDay).map(([day, slots]) => (
              <div className="day-column" key={day}>
                <h3>{day}</h3>
                {slots.map((slot) => {
                  const driver = driverMap[assignmentMap[slot.id]]
                  return (
                    <div className={`shift-card shift-${slot.shift_type}`} key={slot.id}>
                      <div className="shift-top">
                        <strong>{slot.shift_type}</strong>
                        <span>{slot.start_hour}:00–{slot.end_hour}:00</span>
                      </div>
                      <div className="shift-body">
                        <span>{slot.route} · {slot.vehicle_id}</span>
                        <b>{driver?.name || 'Unassigned'}</b>
                        <small>{driver?.depot || '—'}</small>
                      </div>
                    </div>
                  )
                })}
              </div>
            ))}
          </div>
        </section>
      )}

      {activeTab === 'drivers' && (
        <section className="card">
          <div className="section-head">
            <h2>Driver fairness view</h2>
            <p>Balances are derived from the latest schedule and history.</p>
          </div>
          <div className="driver-table">
            <div className="driver-row header">
              <span>Driver</span><span>Depot</span><span>Rate</span><span>Preference</span><span>Night tolerance</span>
            </div>
            {state.drivers.map((d) => (
              <div className="driver-row" key={d.id}>
                <span>{d.name}</span>
                <span>{d.depot}</span>
                <span>₹{d.hourly_rate}/hr</span>
                <span>{d.preferred_shift || 'none'}</span>
                <span>{d.night_tolerance}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {activeTab === 'audit' && (
        <section className="grid two-col">
          <article className="card">
            <h2>Audit report</h2>
            <div className="metric-list">
              <Metric label="Gini earnings" value={metrics.gini_earnings ?? '—'} />
              <Metric label="Shift CV" value={metrics.shift_count_cv ?? '—'} />
              <Metric label="Avg fatigue" value={metrics.avg_driver_fatigue ?? metrics.avg_fatigue ?? '—'} />
              <Metric label="Rest flags" value={metrics.rest_flags ?? 0} />
              <Metric label="Top earner" value={metrics.top_earner || '—'} />
              <Metric label="Top overloaded" value={metrics.top_overloaded_driver || '—'} />
            </div>
          </article>
          <article className="card">
            <h2>Before vs after</h2>
            {latest?.audit?.baseline ? (
              <div className="bars">
                {Object.entries({
                  baseline_gini: latest.audit.baseline.gini_earnings,
                  current_gini: latest.audit.gini_earnings,
                  baseline_fatigue: latest.audit.baseline.avg_driver_fatigue,
                  current_fatigue: latest.audit.avg_driver_fatigue,
                }).map(([label, value]) => (
                  <div className="bar-row" key={label}>
                    <span>{label}</span>
                    <div className="bar-track"><div className="bar-fill" style={{ width: `${pct(Number(value) || 0, 1)}` }} /></div>
                    <b>{String(value)}</b>
                  </div>
                ))}
              </div>
            ) : (
              <p>Generate a roster to see the baseline comparison.</p>
            )}
          </article>
        </section>
      )}

      {activeTab === 'agent' && (
        <section className="grid two-col">
          <article className="card">
            <h2>Agent goal</h2>
            <textarea value={agentGoal} onChange={(e) => setAgentGoal(e.target.value)} rows={6} />
            <div className="spaced">
              <button onClick={runAgent} disabled={busy}>Run agentic planning loop</button>
            </div>
          </article>
          <article className="card">
            <h2>Agent output</h2>
            {agentResponse ? (
              <>
                <p className="agent-text">{agentResponse.explanation}</p>
                <pre className="json-box">{JSON.stringify(agentResponse.plan, null, 2)}</pre>
              </>
            ) : (
              <p>The agent will parse the goal, recall memory, generate a schedule, evaluate fairness, and revise if needed.</p>
            )}
          </article>
        </section>
      )}
    </div>
  )
}

function Metric({ label, value }) {
  return (
    <div className="metric">
      <span>{label}</span>
      <strong>{String(value)}</strong>
    </div>
  )
}
