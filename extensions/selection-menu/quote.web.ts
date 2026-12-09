export function quote(
  text: string,
  source: { conversation: number; entry: number },
  language?: string,
) {
  const body =
    language === undefined ? text.trim() : `\`\`\`${language}\n${text.replace(/\n+$/, '')}\n\`\`\``
  const lines = [...body.split('\n'), `— #${source.conversation}/${source.entry}`]
  return `${lines.map((line) => (line ? `> ${line}` : '>')).join('\n')}\n\n`
}
