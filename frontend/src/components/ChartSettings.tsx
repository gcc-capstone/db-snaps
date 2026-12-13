import {
  availableKinds,
  chartKindLabels,
  columnLabel,
  type AnalysisResult,
  type ChartConfig,
  type ChartKind,
  type Unit,
} from '../data/analysisResult'

type ChartSettingsProps = {
  result: AnalysisResult
  chart: ChartConfig
  onChange: (chart: ChartConfig) => void
}

// Lets the user override the chart inferred from a result: which column goes on x, which numbers are plotted,
// an optional column to split by, the chart type and the unit.
function ChartSettings({ result, chart, onChange }: ChartSettingsProps) {
  const numeric = result.columns.filter((c) => c.type === 'number' && c.name !== chart.x)
  // Any label column (text or year) can split the chart into series.
  const splittable = result.columns.filter((c) => c.type !== 'number' && c.name !== chart.x)
  const kinds = availableKinds(chart)
  // x is a label column (year, term, name). Numeric columns are the values being plotted;
  // putting one on x would take it off the chart.
  const xOptions = result.columns.filter((c) => c.type !== 'number' || c.name === chart.x)

  // Keeps the config consistent after a change: y never includes x or the split column, and the kind stays available.
  const update = (next: ChartConfig) => {
    const y = next.y.filter((name) => name !== next.x && name !== next.series)
    const fixed = { ...next, y }
    const kinds = availableKinds(fixed)
    onChange(kinds.length === 0 || kinds.includes(fixed.kind) ? fixed : { ...fixed, kind: kinds[0] })
  }

  // Moving the split-by column onto x swaps them: x = Major, split by Year gives each major one bar per year.
  // A line implies a trend over time, so a non-time x switches a line chart to bars (and back).
  const chooseX = (x: string) => {
    const overTime = result.columns.find((c) => c.name === x)?.type === 'date'
    const kind = !overTime && chart.kind === 'line' ? 'bar' : overTime && chart.kind === 'bar' ? 'line' : chart.kind
    update({ ...chart, x, kind, series: chart.series === x ? chart.x : chart.series })
  }

  const toggleY = (name: string) =>
    update({ ...chart, y: chart.y.includes(name) ? chart.y.filter((y) => y !== name) : [...chart.y, name] })

  return (
    <fieldset className="chart-settings">
      <legend className="field-label">Chart</legend>
      <div className="chart-settings-grid">
        <label className="field">
          <span className="field-label">Type</span>
          <select value={chart.kind} onChange={(e) => update({ ...chart, kind: e.target.value as ChartKind })} disabled={kinds.length === 0}>
            {kinds.map((kind) => (
              <option key={kind} value={kind}>{chartKindLabels[kind]}</option>
            ))}
          </select>
        </label>
        {xOptions.length > 1 && (
          <label className="field">
            <span className="field-label">Across (x axis)</span>
            <select value={chart.x} onChange={(e) => chooseX(e.target.value)}>
              {xOptions.map((c) => (
                <option key={c.name} value={c.name}>{columnLabel(c.name)}</option>
              ))}
            </select>
          </label>
        )}
        <label className="field">
          <span className="field-label">Split by</span>
          <select
            value={chart.series ?? ''}
            onChange={(e) => update({ ...chart, series: e.target.value || undefined })}
            disabled={splittable.length === 0}
          >
            <option value="">Nothing</option>
            {splittable.map((c) => (
              <option key={c.name} value={c.name}>{columnLabel(c.name)}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">Values are</span>
          <select value={chart.unit ?? ''} onChange={(e) => update({ ...chart, unit: e.target.value as Unit })}>
            <option value="">Numbers</option>
            <option value="%">Percents</option>
          </select>
        </label>
      </div>
      {/* Only worth showing when there is a choice: with one number column, it is always plotted. */}
      {numeric.length > 1 && (
        <div className="chart-settings-values">
          <span className="field-label">Plot</span>
          {numeric.map((c) => {
            const checked = chart.y.includes(c.name)
            // The last plotted column can't be unticked, so the chart never ends up empty.
            const isLast = checked && chart.y.length === 1
            return (
              <label key={c.name} className="checkbox" title={isLast ? 'At least one value must be plotted' : undefined}>
                <input type="checkbox" checked={checked} disabled={isLast} onChange={() => toggleY(c.name)} />
                <span>{columnLabel(c.name)}</span>
              </label>
            )
          })}
        </div>
      )}
    </fieldset>
  )
}

export default ChartSettings
