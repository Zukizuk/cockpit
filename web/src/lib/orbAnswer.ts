// An agent's answer as plain words, for the line beside the orb (and its reading time): no stars, hashes, backticks
// or list marks, links as their text, code left out, and a table as its cells (a row per line, " · " between cells,
// its rule of dashes gone) instead of pipes. The open conversation shows the answer formatted (OrbAnswer.tsx).
const TABLE_ROW = /^\s*\|(.*)\|\s*$/
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$|^\s*\|\s*:?-+:?\s*\|\s*$/

const tableAsWords = (md: string) =>
  md
    .split('\n')
    .filter(line => !TABLE_RULE.test(line))
    .map(line => {
      const row = TABLE_ROW.exec(line)
      return row ? row[1].split('|').map(c => c.trim()).join(' · ') : line
    })
    .join('\n')

export const orbPlain = (md: string) =>
  tableAsWords(md.replace(/```[\s\S]*?```/g, ' '))
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s?)/gm, '')
    .replace(/(\*\*|__|\*|_|~~)(.+?)\1/g, '$2')
    .replace(/\s+\n/g, '\n')
    .trim()
