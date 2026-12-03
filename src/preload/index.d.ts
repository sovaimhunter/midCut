import type { BiliCutApi } from '../shared/types'

declare global {
  interface Window {
    api: BiliCutApi
  }
}
