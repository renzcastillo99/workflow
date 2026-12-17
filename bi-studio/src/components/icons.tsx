import {
  BarChartHorizontal,
  Calendar,
  ChartArea,
  ChartColumn,
  ChartLine,
  ChartPie,
  ChartScatter,
  CaseSensitive,
  Donut,
  Hash,
  LayoutGrid,
  ListFilter,
  Sigma,
  Table,
  ToggleLeft,
  Type,
} from 'lucide-react';
import type { ColType, VisualType } from '../types';

export const VISUAL_ICONS: Record<VisualType, typeof Table> = {
  column: ChartColumn,
  bar: BarChartHorizontal,
  line: ChartLine,
  area: ChartArea,
  pie: ChartPie,
  donut: Donut,
  treemap: LayoutGrid,
  scatter: ChartScatter,
  card: Hash,
  table: Table,
  slicer: ListFilter,
  text: Type,
};

export function ColIcon({ type, size = 13 }: { type: ColType; size?: number }) {
  const cls = 'shrink-0 text-pbi-mute';
  if (type === 'number') return <Sigma size={size} className={cls} aria-label="number" />;
  if (type === 'date') return <Calendar size={size} className={cls} aria-label="date" />;
  if (type === 'boolean') return <ToggleLeft size={size} className={cls} aria-label="true/false" />;
  return <CaseSensitive size={size} className={cls} aria-label="text" />;
}
