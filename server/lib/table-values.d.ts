/** A block of cells: rows and columns from 0, row 0 being the header (Excel's row 1). */
export type Range = { r0: number; c0: number; r1: number; c1: number }
export function colLetters(i: number): string
export function colIndex(letters: string): number
export function block(a: { r: number; c: number }, b: { r: number; c: number }): Range
export function cellName(r: number, c: number): string
export function rangeName(g: Range): string
export function parseRange(text: string): Range | null
export const OPEN_END: number
export function numberIn(v: string): number | null
export const MONTHS: string[]
export function dateIn(v: string, year?: number): string | null
export type Cell = { value: string; error?: string }
export function evaluate(rows: string[][]): Cell[][]
export function hasFormulas(rows: string[][]): boolean
export function isTotalRow(row: string[]): boolean
export function totalRows(rows: string[][]): Set<number>
export function valuesOf(rows: string[][]): string[][]
