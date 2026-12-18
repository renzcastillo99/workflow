import type { Column, Dataset, Filter, Measure, Page, Report, Row, ValueField, Visual, VisualType } from '../types';
import { uid } from './util';

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const REGIONS: Record<string, { w: number; cities: string[] }> = {
  Luzon: { w: 0.55, cities: ['Manila', 'Quezon City', 'Baguio', 'Angeles'] },
  Visayas: { w: 0.25, cities: ['Cebu City', 'Iloilo', 'Bacolod'] },
  Mindanao: { w: 0.2, cities: ['Davao', 'Cagayan de Oro', 'Zamboanga'] },
};
const CATEGORIES: Record<string, { w: number; cost: number; maxUnits: number; products: [string, number][] }> = {
  Electronics: { w: 0.3, cost: 0.78, maxUnits: 2, products: [['Smartphone', 14500], ['Laptop', 38900], ['Earbuds', 2400], ['Smartwatch', 6800]] },
  'Home & Living': { w: 0.25, cost: 0.66, maxUnits: 3, products: [['Air Fryer', 4200], ['Rice Cooker', 2100], ['Electric Fan', 1800], ['Vacuum Cleaner', 7600]] },
  Fashion: { w: 0.25, cost: 0.55, maxUnits: 4, products: [['Sneakers', 3600], ['Polo Shirt', 850], ['Handbag', 2900], ['Denim Jeans', 1500]] },
  Grocery: { w: 0.2, cost: 0.82, maxUnits: 12, products: [['Coffee Beans', 480], ['Instant Noodles Box', 360], ['Cooking Oil 5L', 720], ['Snack Box', 540]] },
};
const CHANNELS: [string, number][] = [['Online Store', 0.35], ['Marketplace', 0.3], ['Retail Store', 0.25], ['Wholesale', 0.1]];

function pickWeighted<T>(items: [T, number][], r: number): T {
  let acc = 0;
  for (const [v, w] of items) {
    acc += w;
    if (r <= acc) return v;
  }
  return items[items.length - 1][0];
}

export function buildSampleDataset(): Dataset {
  const rnd = mulberry32(42);
  const rows: Row[] = [];
  const start = Date.UTC(2023, 0, 1);
  const days = 731;
  let order = 1;
  for (let d = 0; d < days; d++) {
    const ms = start + d * 86_400_000;
    const dt = new Date(ms);
    const month = dt.getUTCMonth();
    const growth = 1 + d / 900; // sales grow ~80% over two years
    const season = [0.85, 0.8, 0.9, 0.95, 1, 0.95, 0.95, 1, 1.05, 1.1, 1.3, 1.5][month];
    const n = Math.max(0, Math.round(rnd() * 2.6 * growth * season));
    for (let i = 0; i < n; i++) {
      const region = pickWeighted(Object.entries(REGIONS).map(([k, v]) => [k, v.w] as [string, number]), rnd());
      const cities = REGIONS[region].cities;
      const city = cities[Math.floor(rnd() * cities.length)];
      const category = pickWeighted(Object.entries(CATEGORIES).map(([k, v]) => [k, v.w] as [string, number]), rnd());
      const cat = CATEGORIES[category];
      const [product, base] = cat.products[Math.floor(rnd() * cat.products.length)];
      const channel = pickWeighted(CHANNELS, rnd());
      const units = 1 + Math.floor(rnd() * cat.maxUnits);
      const price = Math.round(base * (0.92 + rnd() * 0.16));
      const revenue = units * price;
      const cost = Math.round(revenue * (cat.cost + (rnd() - 0.5) * 0.08));
      rows.push({
        'Order ID': `SO-${String(order++).padStart(5, '0')}`,
        Date: ms,
        Region: region,
        City: city,
        Category: category,
        Product: product,
        Channel: channel,
        Units: units,
        'Unit Price': price,
        Revenue: revenue,
        Cost: cost,
      });
    }
  }
  const columns: Column[] = [
    { name: 'Order ID', type: 'text' },
    { name: 'Date', type: 'date' },
    { name: 'Region', type: 'text' },
    { name: 'City', type: 'text' },
    { name: 'Category', type: 'text' },
    { name: 'Product', type: 'text' },
    { name: 'Channel', type: 'text' },
    { name: 'Units', type: 'number' },
    { name: 'Unit Price', type: 'number' },
    { name: 'Revenue', type: 'number' },
    { name: 'Cost', type: 'number' },
  ];
  return { name: 'Sales', columns, rows };
}

// ---------- default report ----------

export function newVisual(type: VisualType, over: Partial<Visual> = {}): Visual {
  const size: Record<VisualType, [number, number]> = {
    card: [6, 4],
    column: [10, 9],
    bar: [10, 9],
    line: [12, 9],
    area: [12, 9],
    pie: [8, 9],
    donut: [8, 9],
    scatter: [12, 10],
    treemap: [12, 10],
    table: [12, 10],
    slicer: [5, 9],
    text: [10, 3],
  };
  const [w, h] = size[type];
  return {
    id: uid('v'),
    type,
    title: '',
    showTitle: true,
    x: 0,
    y: 0,
    w,
    h,
    dims: {},
    vals: {},
    options: {},
    ...over,
  };
}

const mv = (measure: string): ValueField => ({ id: uid('f'), measure });
const cv = (field: string, fn: ValueField['fn'] = 'sum'): ValueField => ({ id: uid('f'), field, fn });

export function buildSampleReport(): Report {
  const measures: Measure[] = [
    { id: 'm_rev', name: 'Total Revenue', expr: 'SUM([Revenue])', format: 'currency' },
    { id: 'm_cost', name: 'Total Cost', expr: 'SUM([Cost])', format: 'currency' },
    { id: 'm_profit', name: 'Profit', expr: '[Total Revenue] - [Total Cost]', format: 'currency' },
    { id: 'm_margin', name: 'Margin %', expr: 'DIVIDE([Profit], [Total Revenue])', format: 'percent' },
    { id: 'm_orders', name: 'Orders', expr: 'COUNTROWS()', format: 'integer' },
    { id: 'm_aov', name: 'Avg Order Value', expr: 'DIVIDE([Total Revenue], [Orders])', format: 'currency' },
    {
      id: 'm_share',
      name: 'Share of Total',
      expr: 'DIVIDE([Total Revenue], CALCULATE([Total Revenue], ALL()))',
      format: 'percent',
    },
  ];
  const V = (type: VisualType, x: number, y: number, w: number, h: number, over: Partial<Visual>) =>
    newVisual(type, { x, y, w, h, ...over });

  const overview: Page = {
    id: uid('p'),
    name: 'Sales Overview',
    filters: [],
    visuals: [
      V('text', 0, 0, 10, 3, {
        showTitle: false,
        options: { text: 'Sales Performance', fontSize: 28, bold: true },
      }),
      V('slicer', 10, 0, 6, 3, {
        title: 'Year',
        dims: { axis: [{ field: 'Date', grain: 'year' }] },
        options: { tiles: true },
      }),
      V('slicer', 16, 0, 8, 3, { title: 'Region', dims: { axis: [{ field: 'Region' }] }, options: { tiles: true } }),
      V('card', 0, 3, 6, 4, { title: 'Revenue', vals: { values: [mv('m_rev')] } }),
      V('card', 6, 3, 6, 4, { title: 'Profit', vals: { values: [mv('m_profit')] } }),
      V('card', 12, 3, 6, 4, { title: 'Margin', vals: { values: [mv('m_margin')] } }),
      V('card', 18, 3, 6, 4, { title: 'Orders', vals: { values: [mv('m_orders')] } }),
      V('line', 0, 7, 15, 9, {
        title: 'Revenue and profit by month',
        dims: { axis: [{ field: 'Date', grain: 'month' }] },
        vals: { values: [mv('m_rev'), mv('m_profit')] },
      }),
      V('donut', 15, 7, 9, 9, {
        title: 'Revenue by channel',
        dims: { axis: [{ field: 'Channel' }] },
        vals: { values: [mv('m_rev')] },
      }),
      V('column', 0, 16, 8, 9, {
        title: 'Revenue by category and region',
        dims: { axis: [{ field: 'Category' }], legend: [{ field: 'Region' }] },
        vals: { values: [mv('m_rev')] },
        options: { stacked: true },
      }),
      V('bar', 8, 16, 8, 9, {
        title: 'Top cities by revenue',
        dims: { axis: [{ field: 'City' }] },
        vals: { values: [mv('m_rev')] },
        options: { topN: 7, labels: true },
      }),
      V('table', 16, 16, 8, 9, {
        title: 'Category summary',
        dims: { dims: [{ field: 'Category' }] },
        vals: { values: [mv('m_rev'), mv('m_margin'), mv('m_share')] },
        options: { totals: true },
      }),
    ],
  };

  const products: Page = {
    id: uid('p'),
    name: 'Products',
    filters: [],
    visuals: [
      V('text', 0, 0, 12, 3, { showTitle: false, options: { text: 'Product performance', fontSize: 28, bold: true } }),
      V('slicer', 12, 0, 12, 3, {
        title: 'Category',
        dims: { axis: [{ field: 'Category' }] },
        options: { tiles: true },
      }),
      V('scatter', 0, 3, 12, 11, {
        title: 'Volume vs margin (bubble = revenue)',
        dims: { axis: [{ field: 'Product' }] },
        vals: { x: [cv('Units')], y: [mv('m_margin')], size: [mv('m_rev')] },
      }),
      V('treemap', 12, 3, 12, 11, {
        title: 'Revenue by product',
        dims: { axis: [{ field: 'Product' }] },
        vals: { values: [mv('m_rev')] },
      }),
      V('table', 0, 14, 24, 10, {
        title: 'Product detail',
        dims: { dims: [{ field: 'Category' }, { field: 'Product' }] },
        vals: { values: [cv('Units'), mv('m_rev'), mv('m_profit'), mv('m_margin'), mv('m_share')] },
        options: { totals: true },
      }),
    ],
  };

  return {
    id: uid('r'),
    name: 'Sales dashboard',
    pages: [overview, products],
    measures,
    filters: [] as Filter[],
    theme: 'classic',
    currency: '₱',
  };
}

export function emptyReport(): Report {
  return {
    id: uid('r'),
    name: 'Untitled report',
    pages: [{ id: uid('p'), name: 'Page 1', visuals: [], filters: [] }],
    measures: [],
    filters: [],
    theme: 'classic',
    currency: '₱',
  };
}
