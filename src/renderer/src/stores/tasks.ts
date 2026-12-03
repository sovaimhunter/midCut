import { create } from 'zustand'
import type { TaskInfo } from '@shared/types'

interface TasksState {
  tasks: Record<string, TaskInfo>
  upsert(task: TaskInfo): void
}

export const useTasks = create<TasksState>((set) => ({
  tasks: {},
  upsert: (task) => set((s) => ({ tasks: { ...s.tasks, [task.id]: task } }))
}))

/** 应用启动时调用一次：拉取已有任务，并订阅之后的变化 */
export function initTaskSync(): () => void {
  const { upsert } = useTasks.getState()
  void window.api.tasks.list().then((list) => list.forEach(upsert))
  return window.api.tasks.onUpdate(upsert)
}
