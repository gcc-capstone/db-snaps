import { columnLabel, formatCell, formatValue, isTimeSeries, type AnalysisResult, type ChartConfig } from '../data/analysisResult'

type ResultTableProps = {
  result: AnalysisResult
  chart: ChartConfig
  caption?: string
}

// Every column and row of a result. For a time series, adds the change in the chart's first y column.
function ResultTable({ result, chart, caption }: ResultTableProps) {
  const unit = chart.unit ?? ''
  const changeColumn = isTimeSeries(result, chart) ? chart.y[0] : null
  // Only measured (y) columns get the unit; a count next to a percent stays a plain number.
  const unitFor = (name: string) => (chart.y.includes(name) ? unit : '')

  return (
    <div className="table-wrap">
      <table className="table">
        {caption && <caption className="visually-hidden">{caption}</caption>}
        <thead>
          <tr>
            {result.columns.map((c) => (
              <th key={c.name} scope="col" className={c.type === 'number' ? 'numeric' : undefined}>
                {columnLabel(c.name)}
              </th>
            ))}
            {changeColumn && <th scope="col" className="numeric">Change</th>}
          </tr>
        </thead>
        <tbody>
          {result.rows.map((row, i) => {
            const current = changeColumn ? row[changeColumn] : null
            const previous = changeColumn && i > 0 ? result.rows[i - 1][changeColumn] : null
            const change = typeof current === 'number' && typeof previous === 'number' ? Math.round((current - previous) * 10) / 10 : null
            return (
              <tr key={i}>
                {result.columns.map((c) => (
                  <td key={c.name} className={c.type === 'number' ? 'numeric' : undefined}>
                    {formatCell(row[c.name], c.type, unitFor(c.name))}
                  </td>
                ))}
                {changeColumn && (
                  <td className="numeric">
                    {change === null ? '—' : `${change > 0 ? '+' : ''}${formatValue(change, unit === '%' ? '' : unit)}${unit === '%' ? ' pts' : ''}`}
                  </td>
                )}
              </tr>
            )
          })}
        </tbody>
      </table>
      {result.truncated && <p className="muted small">Showing the first {result.rows.length.toLocaleString()} rows.</p>}
    </div>
  )
}

export default ResultTable
