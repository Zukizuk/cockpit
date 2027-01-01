import type { ColumnSetting, TableMeta } from '../../web/src/lib/tableFormat'
import type { Range } from './table-values.js'

export type ChartKind = 'bar' | 'line' | 'pie'
export type Agg = 'sum' | 'avg' | 'count'
/** Grouped: the column (from 0) whose values make the labels, and how each group's numbers are added up. */
export type GroupBy = { by: number; how: Agg }
export type ChartSeries = { name: string; values: (number | null)[]; set: ColumnSetting | null }
export type ChartData = { labels: string[]; series: ChartSeries[]; labelSet: ColumnSetting | null; groups?: { by: string; how: Agg; rows: number } }

export function parseChartRef(ref: string): { path: string; range: Range | null; kind: ChartKind; group: GroupBy | null; values: boolean }
export function valueColumns(shown: string[][], g: Range, by: number, meta?: TableMeta | null): number[]
export function chartFrom(rows: string[][], shown: string[][], meta: TableMeta | null | undefined, range: Range | null, group: GroupBy | null): ChartData | null
export function isEmpty(chart: ChartData): boolean
export function chartTitle(table: string, chart: ChartData | null, range: Range | null, rows: number): string
