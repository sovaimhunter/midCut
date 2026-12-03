import { create } from 'zustand'

export type Route =
  { page: 'workspaces' } | { page: 'settings' } | { page: 'workspace'; id: string }

interface NavState {
  route: Route
  go(route: Route): void
}

export const useNav = create<NavState>((set) => ({
  route: { page: 'workspaces' },
  go: (route) => set({ route })
}))

/** 这些错误的解决办法在设置页里 */
export function errorNeedsSettings(code: string): boolean {
  return (
    code === 'ytdlp.signin' ||
    code === 'ytdlp.cookies' ||
    code === 'ytdlp.ratelimit' ||
    code === 'network'
  )
}
