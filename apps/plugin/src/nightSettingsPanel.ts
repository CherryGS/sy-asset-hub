import { t } from './i18n'
import { nightDefaults, type NightPreferences, type NightSettings } from './nightSettings'
import { mountain } from './nightSettingsArt'
import { range, rangeValue, row, toggle } from './settingsFields'

type Choice = NightSettings['mode'] | 'auto'

function choices(key: 'mode' | 'sample', label: string) {
  return `<div class="ah-choices" data-key="${key}" role="group" aria-label="${label}">
    ${key === 'sample' ? `<button data-value="auto">${t('跟随默认', 'Default')}</button>` : ''}
    <button data-value="invert">${t('反色', 'Invert')}</button>
    <button data-value="dim">${t('降低亮度', 'Dim')}</button>
  </div>`
}

export function nightPage(title: string, footer: string) {
  const mode = t('默认效果', 'Default filter')
  const sample = t('单图效果', 'Per-image filter')
  const picture = mountain()
  return `<section data-panel="night" hidden>
    <header><h1>${title}</h1><label><span></span><input type="checkbox" class="b3-switch" role="switch" aria-label="${title}" data-key="enabled"></label></header>
    <div class="ah-pane">
      <p class="ah-note">${t('暗色模式下，笔记和资源库中的同一张图片共用滤镜。可在图片菜单中单独设置，不会修改原图。',
        'In dark mode, notes and the library share a filter for each image. Use the image menu to override it. The original stays unchanged.')}</p>
      <div class="ah-night-fields">
        ${row(mode, t('用于未单独设置的图片。', 'Applies to images without an override.'), choices('mode', mode))}
        ${range('level', t('图片亮度', 'Brightness'), t('仅对「降低亮度」生效。', 'Only affects dimmed images.'), 10, 100, 5)}
        ${toggle('zoom', t('放大时沿用滤镜', 'Keep filter when zoomed in'),
          t('关闭后，放大查看时显示原图。', 'Turn off to see the original when zoomed in.'))}
        <div class="ah-comparison">
          <figure>${picture}<figcaption>${t('原图', 'Original')}</figcaption></figure>
          <figure class="ah-result">${picture}<figcaption></figcaption></figure>
        </div>
        ${row(sample, t('仅供预览，不会保存。', 'Preview only. This choice is temporary.'), choices('sample', sample))}
      </div>
    </div>
    ${footer}
  </section>`
}

export function bindNight(panel: HTMLElement, preferences: NightPreferences) {
  const enabled = panel.querySelector<HTMLInputElement>('[data-key=enabled]')!
  const level = panel.querySelector<HTMLInputElement>('[data-key=level]')!
  const zoom = panel.querySelector<HTMLInputElement>('[data-key=zoom]')!
  const message = panel.querySelector<HTMLElement>('[role=status]')!
  const buttons = panel.querySelectorAll<HTMLButtonElement>('[data-value]')
  let mode = preferences.get().mode
  let sample: Choice = 'auto'

  function preview() {
    for (const button of buttons) {
      const selection = button.parentElement!.dataset.key === 'mode' ? mode : sample
      button.setAttribute('aria-pressed', String(button.dataset.value === selection))
    }
    rangeValue(level, true)
    const follow = sample === 'auto'
    const invert = (follow ? mode : sample) === 'invert'
    panel.querySelector<SVGElement>('.ah-result svg')!.style.filter = invert ? 'invert(1)' : `brightness(${level.value}%)`
    panel.querySelector('.ah-result figcaption')!.textContent = (follow ? t('默认', 'Default') : t('单图指定', 'This image')) +
      ' · ' + (invert ? t('反色', 'Invert') : t(`亮度 ${level.value}%`, `Brightness ${level.value}%`))
  }
  function render() {
    message.textContent = preferences.status() || t('更改会自动保存', 'Changes save automatically')
    if (preferences.pending()) return
    const options = preferences.get()
    enabled.checked = options.enabled
    panel.querySelector('header span')!.textContent = options.enabled ? t('已开启', 'On') : t('已关闭', 'Off')
    panel.querySelector<HTMLElement>('.ah-night-fields')!.hidden = !options.enabled
    zoom.checked = options.zoom
    level.value = String(options.level)
    mode = options.mode
    preview()
  }
  enabled.onchange = () => void preferences.refresh({ enabled: enabled.checked })
  zoom.onchange = () => void preferences.refresh({ zoom: zoom.checked })
  level.oninput = preview
  level.onchange = () => void preferences.refresh({ level: Number(level.value) })
  for (const button of buttons) {
    button.onclick = () => {
      if (button.parentElement!.dataset.key === 'sample') sample = button.dataset.value as Choice
      else {
        mode = button.dataset.value as NightSettings['mode']
        void preferences.refresh({ mode })
      }
      preview()
    }
  }
  panel.querySelector<HTMLButtonElement>('.ah-reset')!.onclick = () => {
    if (!window.confirm(t('恢复默认滤镜参数？保留总开关和单张图片的选择。', 'Reset filter preferences? Keep the main switch and per-image filters.'))) return
    sample = 'auto'
    const { mode, level, zoom } = nightDefaults
    void preferences.refresh({ mode, level, zoom })
  }
  render()
  const unsubscribe = preferences.subscribe(render)
  void preferences.refresh()
  return unsubscribe
}
