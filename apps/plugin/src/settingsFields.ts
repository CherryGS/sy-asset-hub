// Only local labels enter the template. Stored settings are applied through DOM properties.
export function row(title: string, note: string, control: string) {
  return `<div class="ah-row"><div>${title}<p>${note}</p></div><div class="ah-control">${control}</div></div>`
}

export function toggle(key: string, title: string, note: string) {
  return row(title, note, `<input type="checkbox" class="b3-switch" role="switch" aria-label="${title}" data-key="${key}">`)
}

export function range(key: string, title: string, note: string, min: number, max: number, step: number) {
  return row(title, note, `<input type="range" min="${min}" max="${max}" step="${step}" aria-label="${title}" data-key="${key}"><output></output>`)
}

export function rangeValue(input: HTMLInputElement | HTMLSelectElement, percent: boolean) {
  if (input.type !== 'range') return
  const display = input.value + (percent ? '%' : '')
  input.nextElementSibling!.textContent = display
  input.setAttribute('aria-valuetext', display)
}
