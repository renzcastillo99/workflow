import { useMemo } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  Treemap,
  XAxis,
  YAxis,
  ZAxis,
  LabelList,
} from 'recharts';
import type { FormatKind, Key } from '../../types';
import { formatValue } from '../../engine/format';
import type { VisualResult, ValDef } from '../../engine/visualQuery';
import { trunc, type ChartProps } from './shared';

interface Series {
  key: string;
  name: string;
  fmt: FormatKind;
}
interface Datum {
  __name: string;
  __key: Key;
  [k: string]: string | number | null | Key;
}

const GRID = 'rgb(var(--line) / 0.2)';
const AXIS = { fontSize: 11, fill: 'rgb(var(--mute))' };

function cmp(a: string, b: string) {
  return a.localeCompare(b, undefined, { numeric: true });
}

/** Turn query groups into Recharts rows. With a legend the second dimension becomes one series per value. */
export function buildCartesian(res: VisualResult, hasLegend: boolean): { data: Datum[]; series: Series[] } {
  const { groups } = res.out;
  if (!hasLegend) {
    const series: Series[] = res.defs.map((d) => ({ key: d.id, name: d.label, fmt: d.fmt }));
    const data = groups.map((g) => {
      const row: Datum = { __name: g.labels[0] ?? '', __key: g.keys[0] ?? null };
      for (const d of res.defs) {
        const v = g.vals[d.id];
        row[d.id] = typeof v === 'number' ? v : null;
      }
      return row;
    });
    return { data, series };
  }
  const def: ValDef | undefined = res.defs[0];
  const byCat = new Map<string, Datum>();
  const legends = new Map<string, string>();
  for (const g of groups) {
    const id = String(g.keys[0]);
    let row = byCat.get(id);
    if (!row) byCat.set(id, (row = { __name: g.labels[0], __key: g.keys[0] }));
    const lg = g.labels[1] ?? '(Blank)';
    legends.set(lg, lg);
    const v = def ? g.vals[def.id] : null;
    row[lg] = typeof v === 'number' ? v : null;
  }
  const names = [...legends.keys()].sort(cmp).slice(0, 24);
  return {
    data: [...byCat.values()],
    series: names.map((n) => ({ key: n, name: n, fmt: def?.fmt ?? 'auto' })),
  };
}

function useTooltip(series: Series[], currency: string) {
  const fmts = new Map(series.map((s) => [s.name, s.fmt]));
  return (v: unknown, name: unknown) => [
    formatValue(typeof v === 'number' ? v : null, fmts.get(String(name)) ?? 'auto', currency),
    String(name),
  ];
}

const tooltipStyle = {
  contentStyle: { fontSize: 12, borderRadius: 10, border: '1px solid rgb(var(--line) / 0.25)', boxShadow: '0 4px 16px rgba(0,0,0,.14)', background: 'rgb(var(--surface))', color: 'rgb(var(--ink))' },
  labelStyle: { fontWeight: 600 },
} as const;

export function CartesianChart({ visual, res, report, colors, activeKey, onPick }: ChartProps) {
  const hasLegend = !!visual.dims.legend?.length;
  const { data, series } = useMemo(() => buildCartesian(res, hasLegend), [res, hasLegend]);
  const fmt = series[0]?.fmt ?? 'auto';
  const cur = report.currency;
  const horizontal = visual.type === 'bar';
  const stacked = !!visual.options.stacked && series.length > 1 && visual.type !== 'line';
  const tip = useTooltip(series, cur);
  const color = (i: number) => (series.length === 1 && visual.options.color ? visual.options.color : colors[i % colors.length]);
  const labelFmt = (v: unknown) => formatValue(typeof v === 'number' ? v : null, fmt, cur, true);
  const catWidth = Math.min(150, Math.max(50, Math.max(0, ...data.map((d) => d.__name.length)) * 6.2));
  const dim = (i: number) => activeKey !== null && data[i]?.__key !== activeKey;

  if (!data.length) return <Empty />;
  const margin = { top: 14, right: 16, bottom: 4, left: 4 };
  const valAxis = (
    <YAxis
      type="number"
      width={52}
      tick={AXIS}
      tickLine={false}
      axisLine={false}
      tickFormatter={(v: number) => formatValue(v, fmt, cur, true)}
    />
  );
  const common = {
    data,
    margin,
    onClick: (st: unknown) => clickIndex(st, (i) => onPick(data[i]?.__key ?? null)),
    style: { cursor: 'pointer' },
  };
  const legend =
    series.length > 1 ? <Legend verticalAlign="top" height={26} iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 11 }} /> : null;
  const tooltip = <Tooltip {...tooltipStyle} formatter={tip} cursor={{ fill: 'rgb(var(--ink) / 0.06)' }} />;

  return (
    <ResponsiveContainer width="100%" height="100%">
      {visual.type === 'column' || visual.type === 'bar' ? (
        <BarChart {...common} layout={horizontal ? 'vertical' : 'horizontal'} barCategoryGap="22%">
          <CartesianGrid stroke={GRID} horizontal={!horizontal} vertical={horizontal} />
          {horizontal ? (
            <>
              <XAxis type="number" tick={AXIS} tickLine={false} axisLine={false} tickFormatter={(v: number) => formatValue(v, fmt, cur, true)} />
              <YAxis type="category" dataKey="__name" width={catWidth} tick={AXIS} tickLine={false} tickFormatter={(s: string) => trunc(s, 22)} interval={0} />
            </>
          ) : (
            <>
              <XAxis dataKey="__name" tick={AXIS} tickLine={false} tickFormatter={(s: string) => trunc(s)} minTickGap={6} />
              {valAxis}
            </>
          )}
          {tooltip}
          {legend}
          {series.map((s, si) => (
            <Bar
              key={s.key}
              dataKey={s.key}
              name={s.name}
              fill={color(si)}
              stackId={stacked ? 'a' : undefined}
              radius={stacked ? 0 : horizontal ? [0, 2, 2, 0] : [2, 2, 0, 0]}
              isAnimationActive={false}
            >
              {data.map((_, i) => (
                <Cell key={i} fill={color(si)} fillOpacity={dim(i) ? 0.3 : 1} />
              ))}
              {visual.options.labels && !stacked ? (
                <LabelList dataKey={s.key} position={horizontal ? 'right' : 'top'} formatter={labelFmt} style={{ fontSize: 10, fill: 'rgb(var(--ink))' }} />
              ) : null}
            </Bar>
          ))}
        </BarChart>
      ) : visual.type === 'line' ? (
        <LineChart {...common}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="__name" tick={AXIS} tickLine={false} tickFormatter={(s: string) => trunc(s, 10)} minTickGap={24} />
          {valAxis}
          {tooltip}
          {legend}
          {series.map((s, si) => (
            <Line
              key={s.key}
              dataKey={s.key}
              name={s.name}
              stroke={color(si)}
              strokeWidth={2.25}
              dot={data.length < 40 ? { r: 2.5 } : false}
              activeDot={{ r: 5 }}
              connectNulls
              isAnimationActive={false}
            >
              {visual.options.labels ? <LabelList dataKey={s.key} position="top" formatter={labelFmt} style={{ fontSize: 10, fill: 'rgb(var(--ink))' }} /> : null}
            </Line>
          ))}
        </LineChart>
      ) : (
        <AreaChart {...common}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="__name" tick={AXIS} tickLine={false} tickFormatter={(s: string) => trunc(s, 10)} minTickGap={24} />
          {valAxis}
          {tooltip}
          {legend}
          {series.map((s, si) => (
            <Area
              key={s.key}
              dataKey={s.key}
              name={s.name}
              stroke={color(si)}
              fill={color(si)}
              fillOpacity={0.28}
              strokeWidth={2}
              stackId={stacked ? 'a' : undefined}
              connectNulls
              isAnimationActive={false}
            />
          ))}
        </AreaChart>
      )}
    </ResponsiveContainer>
  );
}

/** Index of the category under the cursor from Recharts' chart-level click state. */
function clickIndex(state: unknown, onPick: (i: number) => void) {
  const s = state as { activeTooltipIndex?: number | string | null; activeIndex?: number | string | null } | undefined;
  const raw = s?.activeTooltipIndex ?? s?.activeIndex;
  const i = raw === null || raw === undefined ? NaN : Number(raw);
  if (Number.isFinite(i)) onPick(i);
}

export function PieVisual({ visual, res, report, colors, activeKey, onPick }: ChartProps) {
  const def = res.defs[0];
  const donut = visual.type === 'donut';
  const rows = useMemo(
    () =>
      res.out.groups
        .map((g) => ({ name: g.labels[0] ?? '', key: g.keys[0], value: typeof g.vals[def?.id] === 'number' ? (g.vals[def.id] as number) : 0 }))
        .filter((r) => r.value > 0),
    [res, def],
  );
  if (!rows.length) return <Empty />;
  const total = rows.reduce((a, r) => a + r.value, 0);
  return (
    <ResponsiveContainer width="100%" height="100%">
      <PieChart>
        <Tooltip
          {...tooltipStyle}
          formatter={(v: unknown, n: unknown) => [
            `${formatValue(v as number, def.fmt, report.currency)} (${(((v as number) / total) * 100).toFixed(1)}%)`,
            String(n),
          ]}
        />
        <Legend verticalAlign="bottom" iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 11 }} />
        <Pie
          data={rows}
          dataKey="value"
          nameKey="name"
          innerRadius={donut ? '55%' : 0}
          outerRadius="82%"
          paddingAngle={donut ? 1 : 0}
          stroke="rgb(var(--surface))"
          onClick={(_d: unknown, i: number) => onPick(rows[i]?.key ?? null)}
          cursor="pointer"
          isAnimationActive={false}
          label={visual.options.labels ? (p: { percent?: number }) => `${((p.percent ?? 0) * 100).toFixed(0)}%` : false}
          labelLine={false}
        >
          {rows.map((r, i) => (
            <Cell key={i} fill={colors[i % colors.length]} fillOpacity={activeKey !== null && r.key !== activeKey ? 0.3 : 1} />
          ))}
        </Pie>
      </PieChart>
    </ResponsiveContainer>
  );
}

export function TreemapVisual({ res, report, colors, activeKey, onPick }: ChartProps) {
  const def = res.defs[0];
  const rows = useMemo(
    () =>
      res.out.groups
        .map((g, i) => ({
          name: g.labels[0] ?? '',
          key: g.keys[0],
          idx: i,
          size: typeof g.vals[def?.id] === 'number' ? (g.vals[def.id] as number) : 0,
        }))
        .filter((r) => r.size > 0),
    [res, def],
  );
  if (!rows.length) return <Empty />;
  // Recharts clones `content` per cell; `index` is the position in `rows`.
  const content = (p: { x: number; y: number; width: number; height: number; index: number; name?: string; size?: number; idx?: number; key?: Key }) => {
    const { x, y, width, height, index } = p;
    if (width < 2 || height < 2) return <g />;
    const dim = activeKey !== null && rows[index]?.key !== activeKey;
    return (
      <g onClick={() => onPick(rows[index].key ?? null)} style={{ cursor: 'pointer' }}>
        <rect x={x} y={y} width={width} height={height} fill={colors[index % colors.length]} fillOpacity={dim ? 0.3 : 1} stroke="rgb(var(--surface))" strokeWidth={2} rx={2} />
        {width > 54 && height > 30 ? (
          <>
            <text x={x + 8} y={y + 18} fill="#fff" fontSize={12} fontWeight={600}>
              {trunc(rows[index]?.name ?? '', Math.floor(width / 7))}
            </text>
            {height > 46 ? (
              <text x={x + 8} y={y + 34} fill="#fff" fillOpacity={0.9} fontSize={11}>
                {formatValue(rows[index]?.size ?? null, def.fmt, report.currency, true)}
              </text>
            ) : null}
          </>
        ) : null}
      </g>
    );
  };
  return (
    <ResponsiveContainer width="100%" height="100%">
      <Treemap data={rows} dataKey="size" nameKey="name" content={content as never} isAnimationActive={false}>
        <Tooltip {...tooltipStyle} formatter={(v: unknown) => [formatValue(v as number, def.fmt, report.currency), def.label]} />
      </Treemap>
    </ResponsiveContainer>
  );
}

export function ScatterVisual({ visual, res, report, colors, activeKey, onPick }: ChartProps) {
  const [dx, dy, dz] = [res.spec.vals[0], res.spec.vals[1], res.spec.vals[2]];
  const defs = res.defs;
  const pts = useMemo(
    () =>
      res.out.groups
        .map((g, i) => ({
          name: g.labels[0] ?? '',
          key: g.keys[0],
          idx: i,
          x: g.vals[dx?.id],
          y: g.vals[dy?.id],
          z: dz ? g.vals[dz.id] : 1,
        }))
        .filter((p) => typeof p.x === 'number' && typeof p.y === 'number')
        .map((p) => ({ ...p, x: p.x as number, y: p.y as number, z: typeof p.z === 'number' && p.z > 0 ? p.z : 1 })),
    [res, dx, dy, dz],
  );
  if (!dx || !dy) return <Hint text="Add a field to X-axis and Y-axis." />;
  if (!pts.length) return <Empty />;
  const cur = report.currency;
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ScatterChart margin={{ top: 14, right: 20, bottom: 18, left: 4 }}>
        <CartesianGrid stroke={GRID} />
        <XAxis type="number" dataKey="x" name={defs[0].label} tick={AXIS} tickLine={false} tickFormatter={(v: number) => formatValue(v, defs[0].fmt, cur, true)} label={{ value: defs[0].label, position: 'insideBottom', offset: -8, fontSize: 11, fill: 'rgb(var(--mute))' }} />
        <YAxis type="number" dataKey="y" name={defs[1].label} width={52} tick={AXIS} tickLine={false} tickFormatter={(v: number) => formatValue(v, defs[1].fmt, cur, true)} />
        <ZAxis type="number" dataKey="z" range={dz ? [60, 700] : [90, 90]} name={defs[2]?.label ?? ''} />
        <Tooltip
          {...tooltipStyle}
          cursor={{ strokeDasharray: '3 3' }}
          content={({ payload }) => {
            const p = payload?.[0]?.payload as (typeof pts)[number] | undefined;
            if (!p) return null;
            return (
              <div className="rounded border border-line bg-surface px-2.5 py-1.5 text-xs shadow">
                <div className="font-semibold">{p.name}</div>
                <div>{defs[0].label}: {formatValue(p.x, defs[0].fmt, cur)}</div>
                <div>{defs[1].label}: {formatValue(p.y, defs[1].fmt, cur)}</div>
                {dz ? <div>{defs[2].label}: {formatValue(p.z, defs[2].fmt, cur)}</div> : null}
              </div>
            );
          }}
        />
        <Scatter data={pts} onClick={(_d: unknown, i: number) => onPick(pts[i]?.key ?? null)} cursor="pointer" isAnimationActive={false}>
          {pts.map((p, i) => (
            <Cell key={i} fill={visual.options.color ?? colors[i % colors.length]} fillOpacity={activeKey !== null && p.key !== activeKey ? 0.2 : 0.75} stroke="rgb(var(--surface))" />
          ))}
          {visual.options.labels ? <LabelList dataKey="name" position="top" style={{ fontSize: 10, fill: 'rgb(var(--ink))' }} /> : null}
        </Scatter>
      </ScatterChart>
    </ResponsiveContainer>
  );
}

export function Empty() {
  return <Hint text="No data for the current filters." />;
}
export function Hint({ text }: { text: string }) {
  return <div className="flex h-full items-center justify-center px-4 text-center text-xs text-mute">{text}</div>;
}
