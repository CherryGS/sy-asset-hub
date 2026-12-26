import { cutoffs, notices, type Preferences } from './avif/settings'
import { t } from './avif/results'
import { defaults, type AvifOptions } from './avif/selection'
import { t as migration } from './migrationDialogMessages'
import css from './settingsPanel.css?inline'

type MigrationControls = { recursive: HTMLInputElement; preview: HTMLButtonElement; history: HTMLButtonElement }

const paths = {
  image: 'M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 16l5-5 5 5 3-3 5 5 M14 8a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0',
  folder: 'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM7 13h9m-3-3 3 3-3 3',
  search: 'M3 10a7 7 0 1 0 14 0 7 7 0 1 0-14 0M15 15l6 6',
  reset: 'M3 4v6h6M3 10a9 9 0 1 1 1 7',
}

function icon(key: keyof typeof paths) {
  return '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="' + paths[key] + '"/></svg>'
}

// Only local labels enter the template. Stored settings are applied through DOM properties.
function row(title: string, note: string, control: string) {
  return `<div class="ah-row"><div>${title}<p>${note}</p></div><div class="ah-control">${control}</div></div>`
}

function toggle(key: string, title: string, note: string) {
  return row(title, note, `<input type="checkbox" class="b3-switch" role="switch" aria-label="${title}" data-key="${key}">`)
}

function range(key: string, title: string, note: string, min: number, max: number, step: number) {
  return row(title, note, `<input type="range" min="${min}" max="${max}" step="${step}" aria-label="${title}" data-key="${key}"><output></output>`)
}

function select(key: string, title: string, note: string, values: readonly (number | string)[], labels: string[]) {
  return row(title, note, `<select class="b3-select" aria-label="${title}" data-key="${key}">${
    values.map((value, i) => `<option value="${value}">${labels[i]}</option>`).join('')}</select>`)
}

function fields(mobile: boolean) {
  return toggle('paste', t('粘贴时自动转换', 'Convert on paste'), mobile
    ? t('仅限普通编辑器，系统快捷方式「闪念速记」不经过此处。', 'Editor only. The Quick Notes shortcut bypasses editor uploads.')
    : t('关闭后仍会按月归档。', 'Monthly organization stays active when this is off.')) +
    (mobile ? toggle('picker', t('选择图片时自动转换', 'Convert picked images'),
      t('在编辑器中选图时生效。可能包含实况照片的多选批次会跳过。', 'In the editor. Skips batches that may include Live Photos.'))
      : toggle('manual', t('显示「转换为 AVIF」', 'Show “Convert to AVIF”'),
        t('在图片或资源菜单中手动转换，保留原图并替换工作空间内符合条件的引用。', 'Use the image or asset menu to keep the original and update eligible references across the workspace.'))) +
    range('q', t('压缩质量', 'Compression quality'), t('质量过低会模糊小字和细线。', 'Low quality can blur small text and fine lines.'), 1, 100, 1) +
    range('save', t('自动转换的最低节省比例', 'Minimum savings'), t('未达标或文件没有变小就保留原图。', 'Keep the original if it is no larger or savings fall short.'), 0, 80, 5) +
    select('min', t('跳过小图片', 'Skip small images'), t('小于此大小的图片不自动转换。', 'Skip automatic conversion below this size.'),
      cutoffs, cutoffs.map(n => n ? n + ' KiB' : t('不限制', 'No limit'))) +
    select('notice', t('转换通知', 'Notifications'), t('详细通知包含体积变化和原因。', 'Detailed notices include savings and reasons.'),
      notices, [t('详细', 'Detailed'), t('精简', 'Brief'), t('仅异常', 'Issues only')])
}

export function settingsPanel(settings: Preferences, controls?: MigrationControls) {
  const root = document.createElement('div')
  root.className = 'ah-settings'
  const title = t('图片转换', 'Image conversion')
  const search = t('搜索设置', 'Search settings')
  const folder = t('附件迁移', 'Asset migration')
  root.innerHTML = `${controls ? `<aside>
    <div class="ah-find">${icon('search')}<input type="search" class="b3-text-field" placeholder="${search}" aria-label="${search}"></div>
    <nav aria-label="${t('功能列表', 'Tools')}">
      <button data-page="image">${icon('image')}${title}</button>
      <button data-page="folder">${icon('folder')}${folder}</button>
      <p hidden>${t('没有匹配的设置', 'No matching settings')}</p>
    </nav>
  </aside>` : ''}
  <main>
    <section data-panel="image">
      <header><h1>${title}</h1><span>AVIF</span></header>
      <div class="ah-pane">
        <p class="ah-note">${t('在本机有损压缩静态 PNG、JPEG 和 WebP。自动转换成功时只上传 AVIF，请自行保留原图。',
          'Compress still PNG, JPEG and WebP images locally. Compression is lossy. Automatic conversion uploads only the AVIF when selected. Keep your own originals.')}</p>
        ${fields(!controls)}
      </div>
      <footer><span role="status"></span><button class="ah-reset">${icon('reset')}${t('恢复默认设置', 'Reset preferences')}</button></footer>
    </section>
    ${controls ? `<section data-panel="folder" hidden>
      <header><h1>${migration('settings')}</h1></header>
      <div class="ah-pane">
        <div class="ah-note">${migration('settingsDescription')}<p>${migration('local')}</p></div>
        ${row(migration('include'), migration('includeDescription'), '')}
        ${row(migration('bulk'), migration('bulkDescription'), '')}
        ${row(migration('records'), migration('recordsDescription'), '')}
      </div>
    </section>` : ''}
  </main>`
  const style = document.createElement('style')
  style.textContent = css
  root.prepend(style)
  if (controls) {
    const slots = root.querySelectorAll('[data-panel="folder"] .ah-control')
    slots[0].append(controls.recursive)
    slots[1].append(controls.preview)
    slots[2].append(controls.history)
    navigation(root)
  }
  const inputs = root.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-key]')
  const message = root.querySelector<HTMLElement>('[role=status]')!
  const reset = root.querySelector<HTMLButtonElement>('.ah-reset')!
  function value(input: HTMLInputElement | HTMLSelectElement) {
    if (input.type !== 'range') return
    const display = input.value + (input.dataset.key === 'save' ? '%' : '')
    input.nextElementSibling!.textContent = display
    input.setAttribute('aria-valuetext', display)
  }
  function render() {
    message.textContent = settings.status() || t('更改会自动保存', 'Changes save automatically')
    if (settings.pending()) return
    const options = settings.get()
    for (const input of inputs) {
      const v = options[input.dataset.key as keyof AvifOptions]
      if (typeof v === 'boolean') (input as HTMLInputElement).checked = v
      else input.value = String(v)
      value(input)
    }
  }
  for (const input of inputs) {
    input.oninput = () => value(input)
    input.onchange = () => {
      const key = input.dataset.key!
      const v = input.type === 'checkbox' ? (input as HTMLInputElement).checked : key === 'notice' ? input.value : Number(input.value)
      void settings.refresh({ [key]: v })
    }
  }
  reset.onclick = () => {
    const { q, save, min, notice } = defaults
    if (window.confirm(t('恢复默认压缩参数和通知设置？各项开关保持不变。', 'Reset compression and notifications? Switches will stay unchanged.'))) {
      void settings.refresh({ q, save, min, notice })
    }
  }
  render()
  const unsubscribe = settings.subscribe(render)
  void settings.refresh()
  return { root, unsubscribe }
}

function navigation(root: HTMLElement) {
  const search = root.querySelector<HTMLInputElement>('input[type=search]')!
  const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('nav button'))
  const panels = root.querySelectorAll<HTMLElement>('section')
  const empty = root.querySelector<HTMLElement>('nav p')!
  search.oninput = () => {
    const term = search.value.toLowerCase().trim()
    buttons.forEach((button, i) => {
      button.hidden = !(button.textContent + panels[i].textContent).toLowerCase().includes(term)
    })
    empty.hidden = buttons.some(button => !button.hidden)
  }
  search.onkeydown = event => {
    if (event.key === 'Enter') buttons.find(button => !button.hidden)?.click()
  }
  for (const button of buttons) {
    button.onclick = () => {
      search.value = ''
      empty.hidden = true
      for (const item of buttons) {
        item.hidden = false
        if (item === button) item.setAttribute('aria-current', 'page')
        else item.removeAttribute('aria-current')
      }
      for (const panel of panels) panel.hidden = panel.dataset.panel !== button.dataset.page
    }
  }
  buttons[0].click()
}
