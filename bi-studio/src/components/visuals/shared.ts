import type { CrossFilter, Dataset, Filter, Key, Report, Visual } from '../../types';
import type { Env } from '../../engine/expr';
import type { VisualResult } from '../../engine/visualQuery';

export interface BodyProps {
  visual: Visual;
  ds: Dataset;
  report: Report;
  env: Env;
  ambient: Filter[];
  cross: CrossFilter | null;
  onCross: (c: CrossFilter | null) => void;
  colors: string[];
  editing: boolean;
}

export interface ChartProps {
  visual: Visual;
  res: VisualResult;
  report: Report;
  colors: string[];
  /** Key of the category currently cross-filtered by this visual (others dim). */
  activeKey: string | number | null;
  onPick: (key: Key) => void;
}

export const trunc = (s: string, n = 16) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
