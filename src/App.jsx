import React, { useEffect, useMemo, useState } from 'react'
import { api } from './api'

// Navigation tabs configuration
const tabs = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'schedule', label: 'Roster' },
  { id: 'drivers', label: 'Drivers' },
  { id: 'audit', label: 'Audit' },
  { id: 'agent', label: 'Agent' },
]

// Preset goals for quick testing in the Agent tab
const AGENT_PRESETS = [
  {
    label: 'Balanced & Fair',
    goal: 'Make the roster fairer and reduce fatigue risk while keeping earnings balanced.',
  },
  {
    label: 'Minimize Fatigue',
    goal: 'Prioritize driver rest, eliminate consecutive night shifts, and minimize average fatigue.',
  },
  {
    label: 'Equalize Earnings',
    goal: 'Minimize the earnings Gini coefficient so all drivers earn roughly the same amount.',
  },
]

/**
 * Groups an array of objects by a key returned from keyFn.
 */
function groupBy(list, keyFn) {
  return list.reduce((acc, item) => {
    const key = keyFn(item)
    acc[key] = acc[key] || []
    acc[key].push(item)
    return acc
  }, {})
}

/**
 * Converts a numeric value into a clamped percentage (4%–100%) for progress bars.
 */
function pct(value, max) {
  if (!max) return 0
  return Math.max(4, Math.min(100, (value / max) * 100))
}

/**
 * Calculates shift duration in hours, handling overnight shifts that cross midnight.
 */
function getShiftHours(slot) {
  const diff = slot.end_hour - slot.start_hour
  return diff > 0 ? diff : 24 + diff
}

export default function App() {
  // --- Core Navigation & Data State ---
  const [activeTab, setActiveTab] = useState('dashboard')
  const [state, setState] = useState({ drivers: [], slots: [], history: [], schedule_runs: [] })
  const [latest, setLatest] = useState(null)

  // --- Agent State ---
  const [agentGoal, setAgentGoal] = useState(AGENT_PRESETS[0].goal)
  const [agentResponse, setAgentResponse] = useState(null)

  // --- UI Feedback State ---
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [statusMessage, setStatusMessage] = useState('')

  // --- Optimizer Configuration State (sent to /api/generate) ---
  const [config, setConfig] = useState({
    days: 7,
    fairness_weight: 1.0,
    fatigue_weight: 1.2,
    earnings_weight: 0.9,
    night_limit_per_driver: 2,
  })

  // --- Roster & Driver Filter State ---
  const [rosterSearch, setRosterSearch] = useState('')
  const [shiftTypeFilter, setShiftTypeFilter] = useState('all')
  const [driverSearch, setDriverSearch] = useState('')
  const [driverSortBy, setDriverSortBy] = useState('name')

  /**
   * Fetches the latest application state and most recent schedule run in parallel.
   */
  async function refresh() {
    const [s, l] = await Promise.all([api('/api/state'), api('/api/latest')])
    setState(s)
    setLatest(l)
  }

  // Initial data load on component mount
  useEffect(() => {
    refresh().catch((e) => setError(e.message))
  }, [])

  // --- Memoized Lookups & Derived Data ---

  // Fast lookup map: driverId -> driver object
  const driverMap = useMemo(
    () => Object.fromEntries((state.drivers || []).map((d) => [d.id, d])),
    [state.drivers]
  )

  // Fast lookup map: slotId -> slot object
  const slotMap = useMemo(
    () => Object.fromEntries((state.slots || []).map((s) => [s.id, s])),
    [state.slots]
  )

  const assignments = latest?.assignments || []

  // Fast lookup map: slotId -> assigned driverId
  const assignmentMap = useMemo(
    () => Object.fromEntries(assignments.map((a) => [a.slot_id, a.driver_id])),
    [assignments]
  )

  // Unique shift types available in the current slots for the filter dropdown
  const shiftTypes = useMemo(() => {
    const types = new Set((state.slots || []).map((s) => s.shift_type))
    return ['all', ...Array.from(types)]
  }, [state.slots])

  // Filtered slots grouped by date for the Roster board
  const filteredSlotsByDay = useMemo(() => {
    const query = rosterSearch.trim().toLowerCase()
    const filtered = (state.slots || []).filter((slot) => {
      if (shiftTypeFilter !== 'all' && slot.shift_type !== shiftTypeFilter) return false
      if (!query) return true
      const driver = driverMap[assignmentMap[slot.id]]
      return (
        slot.route?.toLowerCase().includes(query) ||
        slot.vehicle_id?.toLowerCase().includes(query) ||
        driver?.name?.toLowerCase().includes(query) ||
        driver?.depot?.toLowerCase().includes(query)
      )
    })
    return groupBy(filtered, (s) => s.date)
  }, [state.slots, shiftTypeFilter, rosterSearch, driverMap, assignmentMap])

  // Per-driver live workload stats calculated from the active assignments
  const driverStatsMap = useMemo(() => {
    const stats = {}
    for (const a of assignments) {
      const slot = slotMap[a.slot_id]
      const driver = driverMap[a.driver_id]
      if (!slot || !driver) continue
      if (!stats[a.driver_id]) {
        stats[a.driver_id] = { shifts: 0, nightShifts: 0, hours: 0, earnings: 0 }
      }
      const hours = getShiftHours(slot)
      stats[a.driver_id].shifts += 1
      stats[a.driver_id].hours += hours
      stats[a.driver_id].earnings += hours * (driver.hourly_rate || 0)
      if (slot.shift_type?.toLowerCase() === 'night') {
        stats[a.driver_id].nightShifts += 1
      }
    }
    return stats
  }, [assignments, slotMap, driverMap])

  // Filtered and sorted drivers for the Drivers tab
  const filteredDrivers = useMemo(() => {
    const query = driverSearch.trim().toLowerCase()
    const list = (state.drivers || []).filter(
      (d) =>
        !query ||
        d.name.toLowerCase().includes(query) ||
        d.depot.toLowerCase().includes(query)
    )

    return [...list].sort((a, b) => {
      const statA = driverStatsMap[a.id] || { shifts: 0, earnings: 0 }
      const statB = driverStatsMap[b.id] || { shifts: 0, earnings: 0 }
      if (driverSortBy === 'earnings') return statB.earnings - statA.earnings
      if (driverSortBy === 'shifts') return statB.shifts - statA.shifts
      if (driverSortBy === 'rate') return b.hourly_rate - a.hourly_rate
      return a.name.localeCompare(b.name)
    })
  }, [state.drivers, driverSearch, driverSortBy, driverStatsMap])

  const metrics = latest?.audit || latest?.metrics || {}

  // --- Action Handlers ---

  /**
   * Seeds synthetic drivers, shifts, and historical data on the backend.
   */
  async function seed() {
    setBusy(true)
    setError('')
    setStatusMessage('')
    try {
      await api('/api/seed', { method: 'POST' })
      await refresh()
      setStatusMessage('Synthetic drivers, shifts, and history seeded successfully.')
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  /**
   * Runs the optimizer with the user's configured weights and constraints.
   */
  async function generate() {
    setBusy(true)
    setError('')
    setStatusMessage('')
    try {
      const run = await api('/api/generate', {
        method: 'POST',
        body: JSON.stringify({
          goal: 'Generate a fair, fatigue-aware roster with balanced earnings.',
          ...config,
        }),
      })
      setLatest(run)
      await refresh()
      setActiveTab('schedule')
      setStatusMessage('New optimized roster generated.')
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  /**
   * Invokes the Cognee-backed agentic planning loop using the natural-language goal.
   */
  async function runAgent() {
    setBusy(true)
    setError('')
    setStatusMessage('')
    try {
      const res = await api('/api/agent/plan', {
        method: 'POST',
        body: JSON.stringify({ goal: agentGoal }),
      })
      setAgentResponse(res)
      setLatest({
        assignments: res.result.assignments,
        audit: res.result.audit,
        metrics: res.result.metrics,
        status: res.result.status,
      })
      await refresh()
      setActiveTab('agent')
      setStatusMessage('Agent planning loop completed.')
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  /**
   * Exports the current roster assignments as a downloadable CSV file.
   */
  function exportRosterCSV() {
    if (!state.slots.length) return
    const headers = ['Date', 'Shift Type', 'Start Hour', 'End Hour', 'Route', 'Vehicle', 'Driver', 'Depot']
    const rows = state.slots.map((slot) => {
      const driver = driverMap[assignmentMap[slot.id]]
      return [
        slot.date,
        slot.shift_type,
        `${slot.start_hour}:00`,
        `${slot.end_hour}:00`,
        slot.route,
        slot.vehicle_id,
        driver?.name || 'Unassigned',
        driver?.depot || '',
      ]
    })

    const csvContent = [headers, ...rows]
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\n')

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.setAttribute('download', `driver-roster-${new Date().toISOString().slice(0, 10)}.csv`)
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
    setStatusMessage('Roster exported to CSV.')
  }

  /**
   * Updates a single numeric field in the optimizer config.
   */
  function updateConfig(key, value) {
    setConfig((prev) => ({ ...prev, [key]: Number(value) }))
  }

  // Top-level KPI cards
  const summaryCards = [
    { label: 'Drivers', value: state.drivers.length },
    { label: 'Shifts', value: state.slots.length },
    { label: 'Assigned', value: `${assignments.length} / ${state.slots.length}` },
    { label: 'Latest status', value: latest?.status || 'none' },
  ]

  return (
    <div className="app-shell">
      {/* Hero Header */}
      <header className="hero">
        <div>
          <p className="eyebrow">Memory-powered scheduling copilot</p>
          <h1>Fair &amp; Fatigue-Aware Driver Shift Scheduling Optimizer</h1>
          <p className="hero-copy">
            A full-stack roster optimizer that balances fairness, fatigue, and earnings while remembering past scheduling decisions with Cognee.
          </p>
        </div>
        <div className="hero-actions">
          <button onClick={seed} disabled={busy}>
            {busy ? 'Working…' : 'Seed synthetic data'}
          </button>
          <button onClick={generate} disabled={busy}>
            Generate roster
          </button>
          <button className="secondary" onClick={runAgent} disabled={busy}>
            Run agent
          </button>
        </div>
      </header>

      {/* Tab Navigation */}
      <nav className="tabs">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            className={activeTab === tab.id ? 'tab active' : 'tab'}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {/* Error & Status Feedback Banners */}
      {error ? (
        <div className="error" role="alert">
          <span>{error}</span>
          <button onClick={() => setError('')} style={{ marginLeft: '1rem' }}>
            Dismiss
          </button>
        </div>
      ) : null}

      {statusMessage ? (
        <div className="card" style={{ marginBottom: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>{statusMessage}</span>
          <button className="secondary" onClick={() => setStatusMessage('')}>
            Dismiss
          </button>
        </div>
      ) : null}

      {/* Summary KPI Strip */}
      <section className="grid stats-grid">
        {summaryCards.map((card) => (
          <article className="card stat-card" key={card.label}>
            <span>{card.label}</span>
            <strong>{card.value}</strong>
          </article>
        ))}
      </section>

      {/* TAB 1: DASHBOARD */}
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

          {/* Interactive Optimizer Weight Controls */}
          <article className="card">
            <h2>Optimizer parameters</h2>
            <div className="metric-list">
              <label>
                <span>Fairness weight: <strong>{config.fairness_weight}</strong></span>
                <input
                  type="range"
                  min="0"
                  max="2"
                  step="0.1"
                  value={config.fairness_weight}
                  onChange={(e) => updateConfig('fairness_weight', e.target.value)}
                />
              </label>
              <label>
                <span>Fatigue weight: <strong>{config.fatigue_weight}</strong></span>
                <input
                  type="range"
                  min="0"
                  max="2"
                  step="0.1"
                  value={config.fatigue_weight}
                  onChange={(e) => updateConfig('fatigue_weight', e.target.value)}
                />
              </label>
              <label>
                <span>Earnings weight: <strong>{config.earnings_weight}</strong></span>
                <input
                  type="range"
                  min="0"
                  max="2"
                  step="0.1"
                  value={config.earnings_weight}
                  onChange={(e) => updateConfig('earnings_weight', e.target.value)}
                />
              </label>
              <label>
                <span>Night limit / driver: <strong>{config.night_limit_per_driver}</strong></span>
                <input
                  type="range"
                  min="0"
                  max="5"
                  step="1"
                  value={config.night_limit_per_driver}
                  onChange={(e) => updateConfig('night_limit_per_driver', e.target.value)}
                />
              </label>
            </div>
            <div className="spaced">
              <button onClick={generate} disabled={busy}>
                Apply &amp; generate roster
              </button>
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

      {/* TAB 2: WEEKLY ROSTER */}
      {activeTab === 'schedule' && (
        <section className="card">
          <div className="section-head" style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '1rem' }}>
            <div>
              <h2>Weekly roster</h2>
              <p>Each card shows the assigned driver for every shift slot.</p>
            </div>

            {/* Roster Search, Shift Filter & CSV Export */}
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
              <input
                type="search"
                placeholder="Search driver, route, vehicle..."
                value={rosterSearch}
                onChange={(e) => setRosterSearch(e.target.value)}
              />
              <select value={shiftTypeFilter} onChange={(e) => setShiftTypeFilter(e.target.value)}>
                {shiftTypes.map((type) => (
                  <option key={type} value={type}>
                    {type === 'all' ? 'All shifts' : type}
                  </option>
                ))}
              </select>
              <button className="secondary" onClick={exportRosterCSV} disabled={!state.slots.length}>
                Export CSV
              </button>
            </div>
          </div>

          <div className="schedule-board">
            {Object.keys(filteredSlotsByDay).length === 0 ? (
              <p>No shifts match the current filter.</p>
            ) : (
              Object.entries(filteredSlotsByDay).map(([day, slots]) => (
                <div className="day-column" key={day}>
                  <h3>{day}</h3>
                  {slots.map((slot) => {
                    const driver = driverMap[assignmentMap[slot.id]]
                    return (
                      <div className={`shift-card shift-${slot.shift_type}`} key={slot.id}>
                        <div className="shift-top">
                          <strong>{slot.shift_type}</strong>
                          <span>
                            {slot.start_hour}:00–{slot.end_hour}:00
                          </span>
                        </div>
                        <div className="shift-body">
                          <span>
                            {slot.route} · {slot.vehicle_id}
                          </span>
                          <b>{driver?.name || 'Unassigned'}</b>
                          <small>{driver?.depot || '—'}</small>
                        </div>
                      </div>
                    )
                  })}
                </div>
              ))
            )}
          </div>
        </section>
      )}

      {/* TAB 3: DRIVERS */}
      {activeTab === 'drivers' && (
        <section className="card">
          <div className="section-head" style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '1rem' }}>
            <div>
              <h2>Driver fairness view</h2>
              <p>Live workload and estimated earnings derived from the active roster.</p>
            </div>

            {/* Driver Search & Sort Controls */}
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
              <input
                type="search"
                placeholder="Search driver or depot..."
                value={driverSearch}
                onChange={(e) => setDriverSearch(e.target.value)}
              />
              <select value={driverSortBy} onChange={(e) => setDriverSortBy(e.target.value)}>
                <option value="name">Sort by Name</option>
                <option value="shifts">Sort by Shifts</option>
                <option value="earnings">Sort by Est. Earnings</option>
                <option value="rate">Sort by Hourly Rate</option>
              </select>
            </div>
          </div>

          <div className="driver-table">
            <div className="driver-row header">
              <span>Driver</span>
              <span>Depot</span>
              <span>Rate</span>
              <span>Preference</span>
              <span>Shifts (Night)</span>
              <span>Est. Earnings</span>
            </div>
            {filteredDrivers.map((d) => {
              const stat = driverStatsMap[d.id] || { shifts: 0, nightShifts: 0, earnings: 0 }
              return (
                <div className="driver-row" key={d.id}>
                  <span>{d.name}</span>
                  <span>{d.depot}</span>
                  <span>₹{d.hourly_rate}/hr</span>
                  <span>{d.preferred_shift || 'none'}</span>
                  <span>
                    {stat.shifts} ({stat.nightShifts} night)
                  </span>
                  <span>₹{stat.earnings.toLocaleString('en-IN')}</span>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {/* TAB 4: AUDIT */}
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
                    <div className="bar-track">
                      <div className="bar-fill" style={{ width: `${pct(Number(value) || 0, 1)}%` }} />
                    </div>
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

      {/* TAB 5: AGENT */}
      {activeTab === 'agent' && (
        <section className="grid two-col">
          <article className="card">
            <h2>Agent goal</h2>

            {/* Quick Goal Presets */}
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
              {AGENT_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  className="secondary"
                  onClick={() => setAgentGoal(preset.goal)}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <textarea value={agentGoal} onChange={(e) => setAgentGoal(e.target.value)} rows={6} />
            <div className="spaced">
              <button onClick={runAgent} disabled={busy}>
                {busy ? 'Running agent…' : 'Run agentic planning loop'}
              </button>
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

/**
 * Reusable key-value metric display component.
 */
function Metric({ label, value }) {
  return (
    <div className="metric">
      <span>{label}</span>
      <strong>{String(value)}</strong>
    </div>
  )
}
