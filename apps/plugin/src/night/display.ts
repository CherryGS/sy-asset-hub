import { nightDefaults, type NightSettings } from '../nightSettings'
import { t } from '../i18n'
import { markerName } from './address'
import { Preferences, type Choice, type Storage } from './preferences'

export type NightOptions = Omit<NightSettings, 'enabled'>

const note = '.protyle-wysiwyg .img img, .protyle-wysiwyg img.av__cellassetimg, ' +
  '.protyle-wysiwyg .av__celltext--rich img, .protyle-preview .b3-typography img'
const assetTab = '.asset > img'
const viewer = '.viewer-container :is(.viewer-canvas, .viewer-list, .viewer-player) img'
const exclude = ':not(.emoji, .emoji *, [data-type=emoji] *, .protyle-icon *, ' +
  '.protyle-background *, .av__gallery-cover *, picture img, [srcset])'
const noteImage = `:is(${note})${exclude}`

export class NightImages {
  private readonly preferences: Preferences
  private readonly style = document.createElement('style')
  private markers = new Map<string, string | undefined>()
  private includeViewer = true
  private readonly writable: () => boolean
  private readonly options: () => NightOptions

  constructor(storage: Storage, writable: () => boolean, changed: () => void, options: () => NightOptions = () => nightDefaults) {
    this.writable = writable
    this.options = options
    this.preferences = new Preferences(storage, () => {
      this.render()
      changed()
    })
    // SiYuan serializes editor HTML and includes plugin stylesheets in
    // exports. Keep this window's rules in a separate screen-only sheet.
    this.style.media = 'screen'
    document.head.append(this.style)
    this.render()
    void this.preferences.readIfNeeded()
  }

  private get dark() {
    return document.documentElement.dataset.themeMode === 'dark'
  }

  // SiYuan reuses Viewer.js for covers and images outside the editor.
  // Remember the origin while navigating between slides in that viewer.
  trackViewer(target: EventTarget | null) {
    if (target instanceof HTMLImageElement && !target.closest('.viewer-container')) {
      this.includeViewer = target.matches(noteImage) || target.matches(assetTab)
    }
  }

  render() {
    const sources = new Map<string, string | undefined>()
    const rules: string[] = []
    if (this.dark) {
      const { zoom } = this.options()
      const scope = zoom ? [note, assetTab, ...(this.includeViewer ? [viewer] : [])].join(', ') : note
      const eligible = `:is(${scope})${exclude}`
      for (const image of document.images) {
        const src = image.getAttribute('src')
        if (!src || sources.has(src) || !image.matches(eligible)) continue
        const marker = this.markers.has(src) ? this.markers.get(src) : markerName(src, location.origin)
        sources.set(src, marker)
        if (!marker) continue
        rules.push(`${eligible}[src='${CSS.escape(src)}'] { filter: ${this.filter(marker)} !important; }`)
      }
    }
    this.markers = sources
    const css = rules.join('\n')
    if (this.style.textContent !== css) this.style.textContent = css
  }

  filter(marker: string, enlarged = false) {
    const { mode, level, zoom } = this.options()
    if (!this.dark || (enlarged && !zoom)) return
    const choice = this.preferences.choice(marker)
    const treatment = choice === 'default' ? mode : choice
    return treatment === 'dim' ? `brightness(${level}%)` : 'invert(100%)'
  }

  editorAction(image: HTMLImageElement | null) {
    if (!image) return
    const src = image.getAttribute('src')
    const marker = src && markerName(src, location.origin)
    if (!marker) return
    return this.action(marker, true, () => image.isConnected && image.matches(noteImage)
      && src === image.getAttribute('src'))
  }

  action(marker: string, opening: boolean, eligible = () => true) {
    const current = () => this.dark && this.writable() && eligible()
    if (!current()) return
    if (opening) void this.preferences.readIfNeeded(marker)
    const selected = this.preferences.choice(marker)
    if (!this.preferences.available(marker)) return
    const labels = {
      default: t('跟随默认', 'Use default'),
      invert: t('反色', 'Invert'),
      dim: t('降低亮度', 'Dim'),
    }
    return {
      label: t(`夜间图片滤镜（${labels[selected]}）`, `Night image filter (${labels[selected]})`),
      current: () => current() && this.preferences.available(marker) && this.preferences.choice(marker) === selected,
      choices: (Object.keys(labels) as Choice[]).map(choice => ({
        label: labels[choice],
        checked: choice === selected,
        apply: () => {
          if (current()) void this.preferences.set(marker, choice)
        },
      })),
    }
  }

  close() {
    this.preferences.close()
    this.style.remove()
  }
}
