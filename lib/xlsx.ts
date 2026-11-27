import { inflateRawSync } from 'node:zlib'

/**
 * Lightweight zero-dependency .xlsx parser using Node's built-in zlib.
 * Extracts text tables from all worksheets so Excel bank statements
 * (like multi-tab Westpac exports) can be parsed by Claude alongside CSV & PDF.
 */
function unzipEntries(buffer: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>()
  // Locate End of Central Directory (EOCD) signature 0x06054b50
  let eocdOffset = -1
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i
      break
    }
  }
  if (eocdOffset === -1) return entries

  const cdCount = buffer.readUInt16LE(eocdOffset + 10)
  let cdOffset = buffer.readUInt32LE(eocdOffset + 16)

  for (let i = 0; i < cdCount; i++) {
    if (cdOffset + 46 > buffer.length || buffer.readUInt32LE(cdOffset) !== 0x02014b50) break
    const compressionMethod = buffer.readUInt16LE(cdOffset + 10)
    const compressedSize = buffer.readUInt32LE(cdOffset + 20)
    const nameLen = buffer.readUInt16LE(cdOffset + 28)
    const extraLen = buffer.readUInt16LE(cdOffset + 30)
    const commentLen = buffer.readUInt16LE(cdOffset + 32)
    const localHeaderOffset = buffer.readUInt32LE(cdOffset + 42)
    const name = buffer.toString('utf8', cdOffset + 46, cdOffset + 46 + nameLen)

    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26)
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28)
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize)

    try {
      if (compressionMethod === 0) {
        entries.set(name, compressed)
      } else if (compressionMethod === 8) {
        entries.set(name, inflateRawSync(compressed))
      }
    } catch {
      // Skip malformed entry
    }

    cdOffset += 46 + nameLen + extraLen + commentLen
  }

  return entries
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
}

function excelSerialToIsoDate(serial: number): string {
  // Excel epoch starts 1899-12-30 (accounting for the 1900 leap year bug)
  const utcDays = Math.floor(serial - 25569)
  const date = new Date(utcDays * 86400 * 1000)
  return date.toISOString().split('T')[0]
}

function colToIndex(ref: string): number {
  const letters = ref.replace(/\d+/g, '')
  let idx = 0
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64)
  }
  return idx - 1
}

export function extractTextFromXlsx(buffer: Buffer): string {
  const files = unzipEntries(buffer)
  if (files.size === 0) {
    throw new Error('Could not read Excel file')
  }

  // Parse shared strings
  const sharedStrings: string[] = []
  const ssXml = files.get('xl/sharedStrings.xml')?.toString('utf8') ?? ''
  const siRegex = /<si\b[^>]*>([\s\S]*?)<\/si>/g
  let siMatch: RegExpExecArray | null
  while ((siMatch = siRegex.exec(ssXml)) !== null) {
    const texts: string[] = []
    const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g
    let tMatch: RegExpExecArray | null
    while ((tMatch = tRegex.exec(siMatch[1])) !== null) {
      texts.push(decodeXmlEntities(tMatch[1]))
    }
    sharedStrings.push(texts.join(''))
  }

  // Parse workbook sheet names & relationship IDs
  const wbXml = files.get('xl/workbook.xml')?.toString('utf8') ?? ''
  const relsXml = files.get('xl/_rels/workbook.xml.rels')?.toString('utf8') ?? ''
  const relMap = new Map<string, string>()
  const relRegex = /<Relationship\b[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g
  let relMatch: RegExpExecArray | null
  while ((relMatch = relRegex.exec(relsXml)) !== null) {
    const target = relMatch[2].startsWith('xl/') ? relMatch[2] : `xl/${relMatch[2].replace(/^\//, '')}`
    relMap.set(relMatch[1], target)
  }

  const sheets: Array<{ name: string; path: string }> = []
  const sheetRegex = /<sheet\b[^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g
  let sheetMatch: RegExpExecArray | null
  while ((sheetMatch = sheetRegex.exec(wbXml)) !== null) {
    const path = relMap.get(sheetMatch[2])
    if (path) sheets.push({ name: decodeXmlEntities(sheetMatch[1]), path })
  }

  // Prefer a consolidated Master sheet if present to avoid duplicating individual tabs
  const masterSheet = sheets.find((s) => /^master/i.test(s.name))
  const targetSheets = masterSheet ? [masterSheet] : sheets

  const sections: string[] = []

  for (const sheet of targetSheets) {
    const xml = files.get(sheet.path)?.toString('utf8')
    if (!xml) continue

    const rows: string[] = []
    const rowRegex = /<row\b[^>]*>([\s\S]*?)<\/row>/g
    let rowMatch: RegExpExecArray | null
    while ((rowMatch = rowRegex.exec(xml)) !== null) {
      const cells: string[] = []
      const cellRegex = /<c\b([^>]*)>([\s\S]*?)<\/c>/g
      let cellMatch: RegExpExecArray | null
      while ((cellMatch = cellRegex.exec(rowMatch[1])) !== null) {
        const attrs = cellMatch[1]
        const body = cellMatch[2]
        const refMatch = attrs.match(/\br="([A-Z]+\d+)"/)
        const typeMatch = attrs.match(/\bt="([^"]+)"/)
        const colIdx = refMatch ? colToIndex(refMatch[1]) : cells.length
        const cellType = typeMatch ? typeMatch[1] : ''

        let val = ''
        if (cellType === 'inlineStr') {
          const tMatch = body.match(/<t\b[^>]*>([\s\S]*?)<\/t>/)
          val = tMatch ? decodeXmlEntities(tMatch[1]) : ''
        } else {
          const vMatch = body.match(/<v>([\s\S]*?)<\/v>/)
          if (vMatch) {
            const raw = vMatch[1]
            if (cellType === 's') {
              val = sharedStrings[Number(raw)] ?? ''
            } else {
              const num = Number(raw)
              // Convert plausible Excel date serials (years 2020-2035 -> 43831..49674) in first 2 columns
              if (colIdx <= 1 && !Number.isNaN(num) && num > 40000 && num < 55000 && Number.isInteger(num)) {
                val = excelSerialToIsoDate(num)
              } else {
                val = raw
              }
            }
          }
        }

        while (cells.length < colIdx) cells.push('')
        cells[colIdx] = val.replace(/\s+/g, ' ').trim()
      }

      if (cells.some((c) => c !== '')) {
        rows.push(cells.join(' | '))
      }
    }

    if (rows.length > 0) {
      sections.push(`=== Sheet: ${sheet.name} ===\n${rows.join('\n')}`)
    }
  }

  return sections.join('\n\n')
}
