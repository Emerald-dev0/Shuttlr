/**
 * Hand-rolled SVG charts — no chart library, consistent with the design system.
 * AreaChart renders a filled line series; Bars renders a simple bar series.
 */

interface Point {
  label: string
  value: number
}

export function AreaChart({
  data,
  height = 140,
  formatValue = (v: number) => String(v),
  stroke = '#111111',
}: {
  data: Point[]
  height?: number
  formatValue?: (v: number) => string
  stroke?: string
}) {
  if (data.length < 2) return <p className="text-caption">Not enough data yet</p>
  const W = 560
  const H = height
  const padX = 8
  const padTop = 14
  const padBottom = 22
  const max = Math.max(...data.map((d) => d.value)) * 1.15 || 1
  const stepX = (W - padX * 2) / (data.length - 1)
  const x = (i: number) => padX + i * stepX
  const y = (v: number) => padTop + (1 - v / max) * (H - padTop - padBottom)

  const line = data.map((d, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(d.value).toFixed(1)}`).join(' ')
  const area = `${line} L${x(data.length - 1).toFixed(1)},${H - padBottom} L${x(0).toFixed(1)},${H - padBottom} Z`
  const peakIndex = data.reduce((best, d, i) => (d.value > data[best].value ? i : best), 0)

  return (
    <div className="w-full">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Trend over the reporting period">
        <defs>
          <linearGradient id="area-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.16" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <path d={area} fill="url(#area-fill)" />
        <path d={line} fill="none" stroke={stroke} strokeWidth="2.25" strokeLinejoin="round" strokeLinecap="round" />
        {data.map((d, i) => (
          <circle key={i} cx={x(i)} cy={y(d.value)} r={i === peakIndex ? 3.5 : 2} fill={i === peakIndex ? '#F7B500' : stroke} stroke={i === peakIndex ? stroke : 'none'} strokeWidth="1.5" />
        ))}
      </svg>
      <div className="flex justify-between px-1 text-[10px] font-semibold text-faint">
        {data.map((d, i) => (
          <span key={i}>{i % Math.ceil(data.length / 6) === 0 ? d.label : ''}</span>
        ))}
      </div>
      <p className="sr-only">Peak {formatValue(data[peakIndex].value)} on {data[peakIndex].label}</p>
    </div>
  )
}

export function Bars({
  data,
  height = 140,
  highlightMax = true,
}: {
  data: Point[]
  height?: number
  highlightMax?: boolean
}) {
  if (data.length === 0) return <p className="text-caption">Not enough data yet</p>
  const max = Math.max(...data.map((d) => d.value)) || 1
  const maxIdx = highlightMax ? data.findIndex((d) => d.value === max) : -1

  return (
    <div>
      <div className="flex items-end gap-1.5" style={{ height }} role="img" aria-label="Bar chart">
        {data.map((d, i) => (
          <div key={i} className="flex h-full flex-1 flex-col justify-end gap-1.5">
            <div
              className="w-full rounded-t-[4px] transition-all duration-500"
              style={{
                height: `${(d.value / max) * 100}%`,
                minHeight: d.value > 0 ? 3 : 1,
                background: i === maxIdx ? '#F7B500' : '#E4DFD2',
              }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex gap-1.5">
        {data.map((d, i) => (
          <span key={i} className="flex-1 text-center text-[9px] font-semibold leading-tight text-faint">
            {d.label}
          </span>
        ))}
      </div>
    </div>
  )
}
