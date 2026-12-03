import { existsSync } from 'fs'
import { mkdir, readdir } from 'fs/promises'
import { join } from 'path'
import type { Cue, Word } from '@shared/subtitle'
import { readJson, writeJsonAtomic } from './fsutil'
import { SUB_FILES, workspaceDir, workspaceRoot } from './workspacePaths'

/**
 * 字幕页用的工作区列表。
 * TODO(合并 M1)：M1 有完整的工作区列表和步骤栏后，这个文件只保留 createDemoWorkspace（开发用）。
 */
export async function listSubtitleWorkspaces(): Promise<{ id: string; title: string }[]> {
  const root = workspaceRoot()
  if (!existsSync(root)) return []
  const entries = await readdir(root, { withFileTypes: true })
  const result: { id: string; title: string; updated: string }[] = []
  for (const e of entries) {
    if (!e.isDirectory()) continue
    const dir = join(root, e.name)
    if (!existsSync(join(dir, SUB_FILES.current))) continue
    const project = await readJson<{ title?: string; updatedAt?: string }>(
      join(dir, SUB_FILES.project),
      {}
    ).catch(() => ({}) as { title?: string; updatedAt?: string })
    result.push({ id: e.name, title: project.title ?? e.name, updated: project.updatedAt ?? '' })
  }
  return result
    .sort((a, b) => b.updated.localeCompare(a.updated))
    .map(({ id, title }) => ({ id, title }))
}

/** 示例字幕：模拟一段赛事解说，用来在没有 M1–M3 的情况下体验字幕助手 */
const DEMO: [string, string][] = [
  ['Welcome back everyone to the LCK Spring Finals', '欢迎大家回到 LCK 春季赛总决赛'],
  ["it's T1 versus Gen.G and we are into game three", '这是 T1 对阵 Gen.G，现在来到第三局'],
  ['Faker has been absolutely incredible this series', 'Faker 在这个系列赛里表现得太不可思议了'],
  ['look at the way he is controlling the mid lane', '看看他是怎么控制中路的'],
  ['Chovy is under a lot of pressure right now', 'Chovy 现在压力非常大'],
  ['and the jungler is coming for a gank', '打野正在过来抓人'],
  ['Oner finds the angle and Faker follows up', 'Oner 找到了角度，Faker 跟上了'],
  ['first blood goes to T1', '一血归 T1'],
  ['that is a huge lead for Faker in the mid lane', '这对中路的 Faker 来说是巨大的领先'],
  ['now the dragon is up in thirty seconds', '小龙还有三十秒刷新'],
  ['Gen.G want to contest but they are behind on vision', 'Gen.G 想争，但视野落后了'],
  ['Keria lands the hook', 'Keria 命中了钩子'],
  ['oh my goodness what a play from Keria', '天哪，Keria 这波操作太强了'],
  ['T1 take the dragon for free', 'T1 白拿了小龙'],
  ['the gold lead is now over three thousand', '经济领先已经超过三千了'],
  ['Faker is roaming bot side with the teleport', 'Faker 带着传送去下路游走'],
  ['Gumayusi is farming safely in the bot lane', 'Gumayusi 在下路安全发育'],
  ['and here comes the baron call', '现在他们要打大龙了'],
  ['T1 start the baron very quickly', 'T1 很快就开始打男爵'],
  ['can Gen.G steal it', 'Gen.G 能抢下来吗'],
  ['Canyon goes for the smite', 'Canyon 去惩戒了'],
  ['no he misses it and T1 secure the baron', '没有，他没抢到，T1 拿下了大龙'],
  ['this could be the game right here', '这可能就是决胜的一波了'],
  ["Faker's Azir is now a monster", 'Faker 的阿兹尔现在是个怪物'],
  ['they are pushing down the mid lane with baron buff', '他们带着大龙 buff 推中路'],
  ['the inhibitor goes down', '水晶被推掉了'],
  ['Gen.G need a miracle teamfight', 'Gen.G 需要一波奇迹般的团战'],
  ['Chovy flanks from the side', 'Chovy 从侧面绕过来'],
  ['but Faker shuffles him into the team', '但 Faker 把他推进了人群'],
  ['that is the shurima shuffle we love to see', '这就是我们最爱看的沙皇大招'],
  ['ace for T1', 'T1 团灭了对面'],
  ['and they march toward the nexus', '他们向基地进发'],
  ['T1 are your LCK Spring champions', 'T1 是 LCK 春季赛冠军'],
  ['Faker lifts the trophy once again', 'Faker 又一次举起了奖杯'],
  ['what a series what a performance', '多么精彩的系列赛，多么出色的表现'],
  ['we will see you at MSI', '我们 MSI 见']
]

export async function createDemoWorkspace(): Promise<string> {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '')
  let id = `${stamp}-字幕助手示例`
  for (let n = 2; existsSync(workspaceDir(id)); n++) id = `${stamp}-字幕助手示例-${n}`
  const dir = workspaceDir(id)
  await mkdir(dir, { recursive: true })

  const words: Word[] = []
  const cues: Cue[] = []
  let t = 1.2
  DEMO.forEach(([en, zh], k) => {
    const from = words.length
    for (const w of en.split(' ')) {
      const dur = 0.18 + w.length * 0.045
      words.push({ i: words.length, text: w, start: +t.toFixed(2), end: +(t + dur).toFixed(2) })
      t += dur
    }
    const to = words.length - 1
    cues.push({
      id: `c${String(k + 1).padStart(3, '0')}`,
      from,
      to,
      start: words[from].start,
      end: words[to].end,
      en,
      zh
    })
    t += 0.6
  })

  const now = new Date().toISOString()
  await writeJsonAtomic(join(dir, SUB_FILES.project), {
    id,
    title: 'T1 vs Gen.G 春决第三局（示例）',
    duration: Math.ceil(t),
    createdAt: now,
    updatedAt: now
  })
  await writeJsonAtomic(join(dir, SUB_FILES.words), words)
  await writeJsonAtomic(join(dir, SUB_FILES.current), cues)
  return id
}
