// What a shown item is called and its icon, by its format: on its card, in the reader, and on the phone (web/phone).
import { FileCode2, FileSpreadsheet, FileText, FileType2, Film, Globe, Image as ImageIcon, NotebookText, Presentation, SquareSplitHorizontal, type LucideIcon } from 'lucide-react'
import type { ShownEntry } from '../api'

export function kindLabel(e: Pick<ShownEntry, 'format' | 'kind'>) {
  if (e.format === 'article' || e.format === 'link') return 'Article'
  if (e.kind === 'compare') return 'Compare'
  if (e.kind === 'content') return 'Write-up'
  const labels: Record<string, string> = {
    markdown: 'Document', code: 'Code', csv: 'Table', json: 'JSON', image: 'Image', pdf: 'PDF', html: 'Web page', diff: 'Diff',
    video: 'Video', audio: 'Audio', docx: 'Word', sheet: 'Excel', slides: 'PowerPoint', text: 'Text',
  }
  return labels[e.format] || 'File'
}

export function iconFor(e: Pick<ShownEntry, 'format' | 'kind'>): LucideIcon {
  if (e.kind === 'link' || e.format === 'article' || e.format === 'html') return Globe
  if (e.kind === 'compare') return SquareSplitHorizontal
  const map: Record<string, LucideIcon> = {
    markdown: NotebookText, code: FileCode2, json: FileCode2, diff: FileCode2, csv: FileSpreadsheet, sheet: FileSpreadsheet,
    docx: FileType2, slides: Presentation, image: ImageIcon, video: Film, audio: Film, pdf: FileText, text: FileText,
  }
  return map[e.format] || FileText
}
