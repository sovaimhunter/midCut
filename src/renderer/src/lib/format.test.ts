import { describe, expect, it } from 'vitest'
import { ProjectSchema, type Project, type StepId, type StepState } from '@shared/project'
import { projectStatus } from './format'

function project(): Project {
  return ProjectSchema.parse({
    id: 'demo',
    url: 'https://example.com',
    videoId: 'video',
    title: 'Demo',
    duration: 120,
    createdAt: '2026-12-03T00:00:00.000Z',
    updatedAt: '2026-12-03T00:00:00.000Z'
  })
}

function withStep(id: StepId, state: StepState): Project {
  const p = project()
  p.steps.source = { status: 'done', progress: 1 }
  p.steps[id] = state
  return p
}

describe('projectStatus', () => {
  it('跟随素材之后的流程进度', () => {
    expect(projectStatus(withStep('cut', { status: 'done' })).text).toBe('剪辑已确认')
    expect(projectStatus(withStep('translate', { status: 'done' })).text).toBe('翻译已完成')
    expect(projectStatus(withStep('subtitle', { status: 'idle', message: '待校对' })).text).toBe(
      '字幕待校对'
    )
    expect(projectStatus(withStep('subtitle', { status: 'done' })).text).toBe('字幕已校对')
    expect(projectStatus(withStep('export', { status: 'done', progress: 1 })).text).toBe(
      '成片已导出'
    )
    expect(projectStatus(withStep('upload', { status: 'done' })).text).toBe('已投稿')
  })

  it('展示当前正在执行的任务及其进度', () => {
    const status = projectStatus(
      withStep('export', { status: 'running', progress: 0.42, message: '正在编码 42%' })
    )
    expect(status).toEqual({
      text: '导出 · 正在编码 42%',
      tone: 'busy',
      progress: 0.42,
      active: true
    })
  })

  it('优先显示后续步骤的异常和过期状态', () => {
    expect(
      projectStatus(
        withStep('upload', {
          status: 'error',
          error: { code: 'upload', message: '投稿失败' }
        })
      )
    ).toMatchObject({ text: '投稿失败', tone: 'error' })
    expect(projectStatus(withStep('export', { status: 'stale' }))).toMatchObject({
      text: '成片需要重新导出',
      tone: 'warn'
    })
  })
})
