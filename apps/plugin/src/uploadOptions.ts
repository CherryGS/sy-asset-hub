import type { IProtyle } from 'siyuan'
import { safeSegment } from './assets'

type Upload = NonNullable<IProtyle['options']['upload']>

function plainData(value: object | undefined) {
  return value && Object.getPrototypeOf(value) === Object.prototype &&
    Object.values(Object.getOwnPropertyDescriptors(value)).every(property => 'value' in property)
}

function standard(upload: Upload, extra: Upload['extraData']) {
  return upload.url === '/upload' && upload.fieldName === 'file[]' &&
    !upload.handler && !upload.file && !upload.format && extra && plainData(extra) &&
    !('assetsDirPath' in extra) && !('id' in extra) && !('file[]' in extra)
}

export function destination(upload?: Upload) {
  const extra = upload && Object.getOwnPropertyDescriptor(upload, 'extraData')?.value
  const path = extra && Object.getOwnPropertyDescriptor(extra, 'assetsDirPath')?.value
  if (typeof path === 'string') {
    const parts = path.split('/').filter(Boolean)
    if (parts.length && parts.every(safeSegment) && parts[0].toLowerCase() !== 'assets') return 'outside'
  }
  if (!upload || !plainData(upload) || !Object.isExtensible(upload) || upload.validate) return
  const data = Object.getOwnPropertyDescriptor(upload, 'extraData')
  const validation = Object.getOwnPropertyDescriptor(upload, 'validate')
  if (data?.configurable && data.writable && (!validation || (validation.configurable && validation.writable)) &&
    standard(upload, extra)) return 'default'
}

// SiYuan 3.9.1 reads extraData once, synchronously after validation and filtering.
// Keep the validator until that read so even a second validation disarms the getter.
export function directUpload(upload: Upload, files: File[], folder: string,
  current: () => boolean, consumed: () => void) {
  if (destination(upload) !== 'default') return
  const extra = upload.extraData
  const data = Object.getOwnPropertyDescriptor(upload, 'extraData')!
  const validation = Object.getOwnPropertyDescriptor(upload, 'validate')

  let active = true
  let armed = false
  function ownsValidation() {
    return Object.getOwnPropertyDescriptor(upload, 'validate')?.value === validate
  }
  function restore() {
    active = false
    if (Object.getOwnPropertyDescriptor(upload, 'extraData')?.get === read) {
      Reflect.defineProperty(upload, 'extraData', data)
    }
    if (ownsValidation()) {
      if (validation) Reflect.defineProperty(upload, 'validate', validation)
      else Reflect.deleteProperty(upload, 'validate')
    }
  }
  function read() {
    const owned = active && ownsValidation() && Object.getOwnPropertyDescriptor(upload, 'extraData')?.get === read
    restore()
    if (owned && current() && plainData(upload) && standard(upload, extra)) {
      consumed()
      return { ...extra, assetsDirPath: folder }
    }
    return extra
  }
  function validate(input: File[]) {
    if (active && !armed && ownsValidation() && current() && plainData(upload) &&
      upload.extraData === extra && standard(upload, extra) &&
      files.length === input.length && files.every((file, i) => file === input[i])) {
      armed = Reflect.defineProperty(upload, 'extraData', {
        configurable: true, enumerable: data.enumerable, get: read,
        set(value) {
          restore()
          Reflect.defineProperty(upload, 'extraData', { ...data, value })
        },
      })
      if (armed) {
        queueMicrotask(restore)
        return true
      }
    }
    restore()
    return true
  }
  upload.validate = validate
  return restore
}
