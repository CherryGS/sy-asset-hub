// A trailing SiYuan ID supplies the filing month, independent of the current clock.
export function assetMonth(name: string) {
  const match = /(?:^|-)(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)-[a-z0-9]{7}(?:\.[^.]+)?$/.exec(name)
  if (!match) return 'invalidId' as const
  const [, year, month, day, hour, minute, second] = match.map(Number)
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const days = [0, 31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  if (!year || !days[month] || !day || day > days[month] || hour > 23 || minute > 59 || second > 59) {
    return 'invalidDate' as const
  }
  return { folder: 'assets/' + match.slice(1, 3).join('/') }
}
