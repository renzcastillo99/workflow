import type { ReactElement } from 'react'
import { Bar, BarChart, CartesianGrid, Legend, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { summarize } from '../lib/logic'

type S = ReturnType<typeof summarize>
const NAVY = '#1F3A5F', TEAL = '#2A9D8F', AMBER = '#E9A23B', RED = '#C0392B', GREEN = '#3A9D5D', GREY = '#8D99AE'
const H = 250

/**
 * Normal use: fills its container (responsive).
 * `fixedWidth` (used by the printable Report): draws at an exact pixel width, so the printed
 * page looks the same as the screen instead of depending on when the browser re-measures.
 */
function Frame({ fixedWidth, children }: { fixedWidth?: number; children: (w?: number) => ReactElement }) {
  if (fixedWidth) return <div style={{ width: fixedWidth, margin: '0 auto' }}>{children(fixedWidth)}</div>
  return <ResponsiveContainer width="100%" height={H}>{children()}</ResponsiveContainer>
}
const size = (w?: number) => (w ? { width: w, height: H } : {})

export function StatusChart({ data, fixedWidth }: { data: S['statusCounts']; fixedWidth?: number }) {
  return (
    <Frame fixedWidth={fixedWidth}>
      {(w) => (
        <BarChart {...size(w)} data={data} layout="vertical" margin={{ left: 4, right: 20, top: 4, bottom: 4 }}>
          <XAxis type="number" hide allowDecimals={false} />
          <YAxis type="category" dataKey="name" width={fixedWidth ? 118 : 170} tick={{ fontSize: fixedWidth ? 10 : 11 }} interval={0} />
          <Tooltip />
          <Bar dataKey="count" name="Documents" fill={NAVY} isAnimationActive={false} barSize={16}>
            <LabelList dataKey="count" position="right" style={{ fontSize: 11 }} />
          </Bar>
        </BarChart>
      )}
    </Frame>
  )
}

export function MonthlyChart({ data, fixedWidth }: { data: S['months']; fixedWidth?: number }) {
  return (
    <Frame fixedWidth={fixedWidth}>
      {(w) => (
        <BarChart {...size(w)} data={data} margin={{ left: -10, right: 8, top: 8, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 10 }} interval={0} />
          <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
          <Tooltip />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="submitted" name="Submitted" fill={NAVY} isAnimationActive={false} />
          <Bar dataKey="responses" name="Responses received" fill={TEAL} isAnimationActive={false} />
        </BarChart>
      )}
    </Frame>
  )
}

export function CourtChart({ data, fixedWidth }: { data: S['courtBreakdown']; fixedWidth?: number }) {
  return (
    <Frame fixedWidth={fixedWidth}>
      {(w) => (
        <BarChart {...size(w)} data={data} margin={{ left: -10, right: 8, top: 8, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 12 }} />
          <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
          <Tooltip />
          <Legend wrapperStyle={{ fontSize: fixedWidth ? 10 : 12 }} />
          <Bar dataKey="overdue" name="Overdue" stackId="a" fill={RED} isAnimationActive={false} />
          <Bar dataKey="dueSoon" name="Due soon" stackId="a" fill={AMBER} isAnimationActive={false} />
          <Bar dataKey="onTrack" name="On track" stackId="a" fill={GREEN} isAnimationActive={false} />
          <Bar dataKey="other" name="Other / no due date" stackId="a" fill={GREY} isAnimationActive={false} />
        </BarChart>
      )}
    </Frame>
  )
}
