import { create } from 'zustand'
import type { BiliAccount } from '@shared/types'

interface AccountsState {
  loaded: boolean
  accounts: BiliAccount[]
  /** verify = true 时联网检查登录是否有效 */
  refresh(verify?: boolean): Promise<void>
  remove(mid: number): Promise<void>
  /** 扫码登录成功后加进列表 */
  add(account: BiliAccount): void
}

export const useAccounts = create<AccountsState>((set, get) => ({
  loaded: false,
  accounts: [],
  refresh: async (verify = false) => {
    set({ accounts: await window.api.accounts.list(verify), loaded: true })
  },
  remove: async (mid) => {
    await window.api.accounts.remove(mid)
    set({ accounts: get().accounts.filter((a) => a.mid !== mid) })
  },
  add: (account) =>
    set({ accounts: [...get().accounts.filter((a) => a.mid !== account.mid), account] })
}))
