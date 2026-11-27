export type SseFrame = { event: string | null; data: string | null }

function field(line: string, name: string): string | null {
  if (!line.startsWith(`${name}:`)) return null
  const value = line.slice(name.length + 1)
  return value.startsWith(' ') ? value.slice(1) : value
}

function parseBlock(block: string): SseFrame | null {
  let event: string | null = null
  const data: string[] = []
  for (const line of block.split('\n')) {
    if (line.startsWith(':')) continue
    const e = field(line, 'event')
    if (e !== null) event = e
    const d = field(line, 'data')
    if (d !== null) data.push(d)
  }
  if (event === null && data.length === 0) return null
  return { event, data: data.length === 0 ? null : data.join('\n') }
}

export function makeSseParser(): { push(chunk: string): SseFrame[] } {
  let buffer = ''
  return {
    push(chunk) {
      // Kept un-normalised until a full block arrives, so a CR at a chunk edge still pairs with its LF.
      buffer = (buffer + chunk).replace(/\r\n/g, '\n')
      const blocks = buffer.split('\n\n')
      buffer = blocks.pop() ?? ''
      const frames: SseFrame[] = []
      for (const block of blocks) {
        const frame = parseBlock(block)
        if (frame !== null) frames.push(frame)
      }
      return frames
    },
  }
}
