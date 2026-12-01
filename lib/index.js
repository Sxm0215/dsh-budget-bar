/**
 * dsh-budget-bar —— 服务端半边
 *
 * 干三件事：
 *   1. 读 ~/.dsh/sessions 下所有会话的 usage，按天/按会话聚合（增量解析，zstd 分帧）
 *   2. 打平台接口拿余额和累计真实扣款
 *   3. 把结果挂在两个 HTTP 路由上给输入框下方那条用
 *
 * 余额接口要点（踩过的坑）：
 *   GET https://platform.deepseek.com/api/v0/users/get_user_summary
 *   头必须是 **x-dsh-auth-token**；用 Authorization: Bearer 会 401，
 *   因为官方账号登录的 grant token 不是 API key。
 *
 * 这个插件不碰模型，不进上下文，不烧 token。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'

const DSH_HOME = path.join(os.homedir(), '.dsh')
const SESSIONS_DIR = path.join(DSH_HOME, 'sessions')
const CRED_FILE = path.join(DSH_HOME, '.credentials.yaml')
const API = 'https://platform.deepseek.com/api/v0/users/get_user_summary'
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
const DAY_MS = 86400000

// ============================================================
// 价格
// ============================================================
const priceCache = { at: 0, data: null }

function loadPrices() {
  const now = Date.now()
  if (priceCache.data && now - priceCache.at < 5000) return priceCache.data
  const file = new URL('./price.json', import.meta.url)
  const data = JSON.parse(fs.readFileSync(file, 'utf8'))
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: data.peak?.timeZone || 'Asia/Shanghai',
    weekday: 'short',
    hour: '2-digit',
    hour12: false,
  })
  const dayFmt = new Intl.DateTimeFormat('sv-SE', { timeZone: data.peak?.timeZone || 'Asia/Shanghai' })
  const holidays = new Set(data.holidays || [])
  const tierOf = (ts) => {
    const parts = Object.fromEntries(fmt.formatToParts(new Date(ts)).map((x) => [x.type, x.value]))
    if (data.peak?.workdaysOnly && (parts.weekday === 'Sat' || parts.weekday === 'Sun')) return 'offPeak'
    if (holidays.has(dayFmt.format(new Date(ts)))) return 'offPeak'
    const hour = Number(parts.hour)
    for (const [a, b] of data.peak?.windows || []) if (hour >= a && hour < b) return 'peak'
    return 'offPeak'
  }
  priceCache.at = now
  priceCache.data = { ...data, tierOf }
  return priceCache.data
}

const costFromBuckets = (d, m) =>
  (d.missPeak * m.cacheMiss.peak +
    d.missOff * m.cacheMiss.offPeak +
    d.hitPeak * m.cacheHit.peak +
    d.hitOff * m.cacheHit.offPeak +
    d.outPeak * m.output.peak +
    d.outOff * m.output.offPeak) /
  1e6

const blankHour = () => ({
  calls: 0,
  tools: 0,
  missPeak: 0,
  missOff: 0,
  hitPeak: 0,
  hitOff: 0,
  outPeak: 0,
  outOff: 0,
})

const blankDay = () => ({
  calls: 0,
  turns: [],
  tools: 0,
  hours: {},
  cats: {},
  missPeak: 0,
  missOff: 0,
  hitPeak: 0,
  hitOff: 0,
  outPeak: 0,
  outOff: 0,
})
const BUCKETS = ['missPeak', 'missOff', 'hitPeak', 'hitOff', 'outPeak', 'outOff']

/** 预定义类目：顺序固定（跟谁说话 → 看什么 → 干什么 → 兜底），
 *  没发生的就是 0，发生过的自动落位，不按花费重排 —— 每天同一位置看同一个数。 */
const CATEGORY_ORDER = [
  '工作流对话（PC）',
  '私聊',
  '群聊',
  '搜索',
  '抓网页',
  '看 B 站',
  '看抖音',
  '刷贴吧',
  '看知乎',
  '看 GitHub',
  '看文档',
  '看图片',
  '命令行',
  '读文件',
  '改文件',
  '记忆与日记',
  '插件工具',
  '压缩上下文',
  '其他',
]

/** 一件事情的桶：多少笔 + 六类 token。价钱在出报表时按当时的档位算，所以改价不用重解析。 */
const blankCat = () => ({
  count: 0,
  missPeak: 0,
  missOff: 0,
  hitPeak: 0,
  hitOff: 0,
  outPeak: 0,
  outOff: 0,
})

/** 工具名 + 参数 → 「这事花在哪」的类目 */
function toolCategory(name, argsText) {
  const n = String(name || '')
  const a = String(argsText || '')
  // 2026-11-07：她跑的是脚本（刷抖音.cmd / 刷贴吧.cmd），参数里没有网址，
  // 以前全被归到「命令行」。先按脚本名判，再判网址。
  const isTieba = /tieba|贴吧/i.test(a)
  const isDouyin = /douyin|抖音/i.test(a)
  if (isTieba) return '刷贴吧'
  if (isDouyin) return '看抖音'
  if (/^(pwsh|exec|shell|bash|command)$/i.test(n)) return '命令行'
  // 读和改分开：改文件经常要重读上下文，钱不一样
  if (/^(write|edit|apply_patch|multiedit)$/i.test(n)) return '改文件'
  if (/^(read|glob|grep|ls|view)$/i.test(n)) return '读文件'
  if (/^web_search$/i.test(n)) return '搜索'
  if (/^web_fetch$/i.test(n)) {
    if (/bilibili\.com|b23\.tv/i.test(a)) return '看 B 站'
    if (/douyin\.com|iesdouyin/i.test(a)) return '看抖音'
    if (/tieba\.baidu\.com/i.test(a)) return '刷贴吧'
    if (/zhihu\.com/i.test(a)) return '看知乎'
    if (/github\.com/i.test(a)) return '看 GitHub'
    if (/api-docs|platform\.deepseek\.com|docs\./i.test(a)) return '看文档'
    return '抓网页'
  }
  if (/image/i.test(n)) return '看图片'
  if (/^memory_/i.test(n)) return '记忆与日记'
  if (/^(todo_write|ask_user_question)$/i.test(n)) return '其他'
  if (/^(dsh_|qq_|sticker|keep|pending|friendask|self|napcat)/i.test(n)) return '插件工具'
  return '其他'
}

/** 把一份 usage 按笔数均摊进若干个类目（一步里叫了几个工具就摊几份） */
function spreadToCats(day, labels, buckets) {
  if (!labels.length) return
  const share = 1 / labels.length
  for (const label of labels) {
    const c = (day.cats[label] ||= blankCat())
    c.count += 1
    for (const k of BUCKETS) c[k] += buckets[k] * share
  }
}

/** 把 cats 从一份 day 并进另一份（增量解析会分多次读入同一天） */
function mergeCats(into, from) {
  if (!from) return
  for (const [label, c] of Object.entries(from)) {
    const t = (into.cats[label] ||= blankCat())
    t.count += c.count || 0
    for (const k of BUCKETS) t[k] += c[k] || 0
  }
}

/** 把 hours 里的 24 个桶并进目标 day（解析是增量的，同一天可能分好几次读进来） */
function mergeHours(into, from) {
  if (!from) return
  for (const [hour, h] of Object.entries(from)) {
    const t = (into.hours[hour] ||= blankHour())
    t.calls += h.calls || 0
    t.tools += h.tools || 0
    for (const k of BUCKETS) t[k] += h[k] || 0
  }
}

// ============================================================
// 会话解析（增量：按文件 offset 续读）
// ============================================================
const fileCache = new Map()

function walk(dir, out = []) {
  let items
  try {
    items = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const it of items) {
    const p = path.join(dir, it.name)
    if (it.isDirectory()) walk(p, out)
    else if (it.name.endsWith('.jsonl.zstd')) out.push(p)
  }
  return out
}

function sessionMeta(file) {
  const parts = file.split(path.sep)
  const dir = parts[parts.length - 2] || ''
  const m = dir.match(/^onebot-(private|group)-(\d+)(?:-[a-z0-9]+)?$/)
  if (m) {
    const kind = m[1] === 'private' ? 'QQ私聊' : 'QQ群'
    return { key: `onebot-${m[1]}-${m[2]}`, kind, label: `${kind} ${m[2]}` }
  }
  const ws = parts.filter((p) => p.startsWith('--')).slice(-1)[0] || ''
  if (/default-workspace--$/.test(ws)) return { key: 'pc', kind: 'PC', label: 'PC 桌面' }
  if (/qq-workspace--$/.test(ws)) return { key: dir, kind: 'QQ其他', label: dir }
  return { key: dir || 'other', kind: '其他', label: dir || '其他' }
}

/** 一条事件归账：写进当天的六类桶、小时桶，再摊进「这事花在哪」 */
function recordUsage(d, u, time, tierOf, labels, hour) {
  const P = tierOf(time) === 'peak' ? 'Peak' : 'Off'
  const buckets = { missPeak: 0, missOff: 0, hitPeak: 0, hitOff: 0, outPeak: 0, outOff: 0 }
  buckets['miss' + P] = (u.inputTokens || 0) + (u.cacheWriteTokens || 0)
  buckets['hit' + P] = u.cacheReadTokens || 0
  buckets['out' + P] = u.outputTokens || 0
  const h = (d.hours[hour] ||= blankHour())
  h.calls += 1
  for (const k of BUCKETS) {
    d[k] += buckets[k]
    h[k] += buckets[k]
  }
  spreadToCats(d, labels, buckets)
}

/** 这一次模型调用是在干什么：有工具就按工具分类，没有就看会话来源 */
function labelsFor(e, meta) {
  const content = e.data?.message?.content
  const names = []
  if (Array.isArray(content)) {
    for (const b of content) {
      if (b && b.type === 'tool-call' && b.name) names.push(toolCategory(b.name, b.arguments))
    }
  }
  if (names.length) return names
  if (meta.kind === 'PC') return ['工作流对话（PC）']
  if (meta.kind === 'QQ私聊') return ['私聊']
  if (meta.kind === 'QQ群') return ['群聊']
  return ['其他会话']
}

function parseFile(file, entry, tierOf, meta) {
  const st = fs.statSync(file)
  if (entry.size === st.size && entry.mtimeMs === st.mtimeMs) return entry
  if (st.size < (entry.offset || 0)) entry = { offset: 0, size: 0, mtimeMs: 0, days: {}, lastUsage: null, lastTime: 0 }
  const from = entry.offset || 0
  const len = st.size - from
  if (len <= 0) {
    entry.size = st.size
    entry.mtimeMs = st.mtimeMs
    return entry
  }
  const fd = fs.openSync(file, 'r')
  const buf = Buffer.allocUnsafe(len)
  let got = 0
  try {
    got = fs.readSync(fd, buf, 0, len, from)
  } finally {
    fs.closeSync(fd)
  }
  const data = buf.subarray(0, got)
  let lastGood = from
  let i = data.indexOf(ZSTD_MAGIC, 0)
  while (i !== -1) {
    const next = data.indexOf(ZSTD_MAGIC, i + 4)
    const end = next === -1 ? data.length : next
    let text
    try {
      text = zlib.zstdDecompressSync(data.subarray(i, end)).toString('utf8')
    } catch {
      break // 半截帧（正在写），下次再来
    }
    lastGood = from + end
    for (const line of text.split(/\r?\n/)) {
      if (
        !line.includes('assistant/message') &&
        !line.includes('tool/call') &&
        !line.includes('compaction/summary')
      ) {
        continue
      }
      let e
      try {
        e = JSON.parse(line)
      } catch {
        continue
      }
      const when = new Date(e.time)
      const dayKey = when.toLocaleDateString('sv-SE')
      const d = (entry.days[dayKey] ||= blankDay())
      const hour = when.getHours()

      // 工具调用只数次数：用来说明「钱花在哪类事上」
      if (e.type === 'tool/call') {
        d.tools = (d.tools || 0) + 1
        const h = ((d.hours ||= {})[hour] ||= blankHour())
        h.tools = (h.tools || 0) + 1
        continue
      }

      // 压缩上下文：自己有 usage，单独算一类
      if (e.type === 'compaction/summary') {
        const u = e.data?.usage
        if (!u) continue
        recordUsage(d, u, e.time, tierOf, ['压缩上下文'], hour)
        continue
      }

      if (e.type !== 'assistant/message') continue
      const u = e.data?.usage
      if (!u) continue
      recordUsage(d, u, e.time, tierOf, labelsFor(e, meta), hour)
      d.calls += 1
      const turn = e.data?.turn
      if (typeof turn === 'number' && !d.turns.includes(turn)) d.turns.push(turn)
      if (e.time > (entry.lastTime || 0)) {
        entry.lastTime = e.time
        entry.lastUsage = {
          input: u.inputTokens || 0,
          output: u.outputTokens || 0,
          cacheRead: u.cacheReadTokens || 0,
          cacheWrite: u.cacheWriteTokens || 0,
          total: u.totalTokens || (u.inputTokens || 0) + (u.outputTokens || 0) + (u.cacheReadTokens || 0),
          time: e.time,
          turn: e.data?.turn,
        }
      }
    }
    if (next === -1) break
    i = next
  }
  entry.offset = lastGood
  entry.size = st.size
  entry.mtimeMs = st.mtimeMs
  return entry
}

function aggregate(prices) {
  const days = {}
  const perSession = {}
  let lastUsage = null
  for (const file of walk(SESSIONS_DIR)) {
    let entry
    const meta = sessionMeta(file)
    try {
      entry = parseFile(
        file,
        fileCache.get(file) || { offset: 0, size: 0, mtimeMs: 0, days: {}, lastUsage: null, lastTime: 0 },
        prices.tierOf,
        meta
      )
    } catch {
      continue
    }
    fileCache.set(file, entry)
    for (const [day, d] of Object.entries(entry.days)) {
      const t = (days[day] ||= blankDay())
      t.calls += d.calls
      t.tools += d.tools || 0
      for (const k of BUCKETS) t[k] += d[k]
      mergeHours(t, d.hours)
      mergeCats(t, d.cats)
      for (const n of d.turns) if (!t.turns.includes(n)) t.turns.push(n)
    }
    const s = (perSession[meta.key] ||= { ...meta, days: {} })
    for (const [day, d] of Object.entries(entry.days)) {
      const t = (s.days[day] ||= blankDay())
      t.calls += d.calls
      t.tools += d.tools || 0
      for (const k of BUCKETS) t[k] += d[k]
      mergeHours(t, d.hours)
      mergeCats(t, d.cats)
      for (const n of d.turns) if (!t.turns.includes(n)) t.turns.push(n)
    }
    if (entry.lastUsage && (!lastUsage || entry.lastUsage.time > lastUsage.time)) lastUsage = entry.lastUsage
  }
  return { days, perSession, lastUsage }
}

// ============================================================
// 平台账
// ============================================================
function readToken(ctx) {
  // 优先问宿主的 credentials 服务（官方渠道）；拿不到再读凭据文件
  try {
    const creds = ctx.get('credentials')
    const hit = creds?.get?.('deepseek-account-platform/default') ?? creds?.resolve?.('deepseek-account-platform/default')
    if (hit && typeof hit === 'object' && typeof hit.value === 'string' && hit.value) return hit.value
  } catch {
    /* 落到文件兜底 */
  }
  const text = fs.readFileSync(CRED_FILE, 'utf8')
  const block = text.split(/^(?=\s{2}\S)/m).find((b) => b.includes('deepseek-account-platform/default'))
  const m = (block || text).match(/token:\s*(\S+)/)
  if (!m) throw new Error('凭据里没有 deepseek-account-platform/default 的 token')
  return m[1]
}

const balCache = { at: 0, data: null, error: '' }

/** 余额/累计花费的缓存时长，默认 10 分钟，可在 price.json 里用 balanceTtlMs 改（改完不用重启）。
 *  为什么不是 30 秒：平台这个接口是按批结算的（实测同一小时内 total_costs 不动），
 *  30 秒缓存配上分钟级轮询等于每次都真打接口，一天上千次 —— 纯属浪费。
 *  余额是“还剩多少”这种日粒度的事，10 分钟足够；点 ↻ 走 force=1 会立刻绕过它。 */
const BAL_TTL_DEFAULT = 600000

async function fetchBalance(ctx, force) {
  const now = Date.now()
  let ttl = BAL_TTL_DEFAULT
  try {
    const configured = loadPrices().balanceTtlMs
    if (typeof configured === 'number' && configured >= 0) ttl = configured
  } catch {
    /* 价格文件坏了就用默认值 */
  }
  if (!force && balCache.data && now - balCache.at < ttl) return balCache
  try {
    const r = await fetch(API, {
      headers: { 'x-dsh-auth-token': readToken(ctx), accept: 'application/json' },
      signal: AbortSignal.timeout(12000),
    })
    const body = await r.text()
    if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + body.slice(0, 120))
    const j = JSON.parse(body)
    if (j.code !== 0) throw new Error('接口 code=' + j.code + ' ' + (j.msg || ''))
    const biz = j.data?.biz_data
    const pick = (arr, field) => {
      const o = {}
      for (const w of arr || []) o[w.currency] = Number(w[field] ?? 0)
      return o
    }
    balCache.at = now
    balCache.error = ''
    balCache.data = {
      balance: pick(biz.normal_wallets, 'balance'),
      bonus: pick(biz.bonus_wallets, 'balance'),
      spent: pick(biz.total_costs, 'amount'),
    }
  } catch (e) {
    balCache.at = now
    balCache.error = e instanceof Error ? e.message : String(e)
  }
  return balCache
}

// ============================================================
// 组装
// ============================================================
function buildSummary() {
  const prices = loadPrices()
  const agg = aggregate(prices)
  const m = prices.perMillion
  const now = Date.now()
  const today = new Date(now).toLocaleDateString('sv-SE')

  const rowOf = (day) => {
    const d = agg.days[day] || blankDay()
    const miss = d.missPeak + d.missOff
    const hit = d.hitPeak + d.hitOff
    const out = d.outPeak + d.outOff
    const tokens = miss + hit + out
    return {
      day,
      calls: d.calls,
      turns: d.turns.length,
      tokens,
      miss,
      hit,
      out,
      cacheHitPct: tokens ? (hit / tokens) * 100 : 0,
      cost: costFromBuckets(d, m),
    }
  }

  const days7 = []
  for (let k = 6; k >= 0; k--) days7.push(rowOf(new Date(now - k * DAY_MS).toLocaleDateString('sv-SE')))

  const sessions = Object.values(agg.perSession)
    .map((s) => {
      const d = s.days[today]
      if (!d || !d.calls) return null
      const miss = d.missPeak + d.missOff
      const hit = d.hitPeak + d.hitOff
      const out = d.outPeak + d.outOff
      const tokens = miss + hit + out
      // 「花费来源」：三类 token 各花了多少钱（分别是 ¥2/¥0.04/¥8 那三档）
      const parts = {
        miss: { tokens: miss, cost: costFromBuckets({ missPeak: d.missPeak, missOff: d.missOff, hitPeak: 0, hitOff: 0, outPeak: 0, outOff: 0 }, m) },
        hit: { tokens: hit, cost: costFromBuckets({ missPeak: 0, missOff: 0, hitPeak: d.hitPeak, hitOff: d.hitOff, outPeak: 0, outOff: 0 }, m) },
        out: { tokens: out, cost: costFromBuckets({ missPeak: 0, missOff: 0, hitPeak: 0, hitOff: 0, outPeak: d.outPeak, outOff: d.outOff }, m) },
      }
      return {
        key: s.key,
        kind: s.kind,
        label: s.label,
        calls: d.calls,
        turns: d.turns.length,
        tools: d.tools || 0,
        tokens,
        miss,
        hit,
        out,
        parts,
        cacheHitPct: tokens ? (hit / tokens) * 100 : 0,
        cost: costFromBuckets(d, m),
      }
    })
    .filter(Boolean)
    .sort((a, b) => b.cost - a.cost)

  // 今天每小时：0-23 全部预留出来（未到的小时是 0，图表横轴才不会随当前时间伸缩）
  const todayHours = []
  const todayDay = agg.days[today] || blankDay()
  const currentHour = new Date(now).getHours()
  for (let hh = 0; hh < 24; hh++) {
    const h = todayDay.hours?.[hh] || blankHour()
    const peakTokens = h.missPeak + h.hitPeak + h.outPeak
    const offTokens = h.missOff + h.hitOff + h.outOff
    const tokens = peakTokens + offTokens
    todayHours.push({
      peakTokens,
      offTokens,
      // 按 token 类型拆开（堆叠柱要用）
      hitTokens: h.hitPeak + h.hitOff,
      missTokens: h.missPeak + h.missOff,
      outTokens: h.outPeak + h.outOff,
      hour: hh,
      calls: h.calls,
      tools: h.tools || 0,
      tokens,
      cost: costFromBuckets(h, m),
      future: hh > currentHour,
      // 用整点判断这一小时算高峰还是空闲（跟价目表口径一致）
      peak: prices.tierOf(new Date(now).setHours(hh, 0, 0, 0)) === 'peak',
    })
  }

  // 今天「钱花在哪类事上」：先把预定义的类目全部铺出来（哪怕今天 0 笔），
  // 这样结构是稳的，哪天真的去看 B 站/刷贴吧，那一行自己就有数，不用等我加代码。
  const cats = todayDay.cats || {}
  const todayCats = CATEGORY_ORDER.map((label) => {
    const c = cats[label]
    return {
      label,
      count: c ? c.count || 0 : 0,
      cost: c ? costFromBuckets(c, m) : 0,
      tokens: c ? c.missPeak + c.missOff + c.hitPeak + c.hitOff + c.outPeak + c.outOff : 0,
      active: Boolean(c && c.count),
    }
  })
  // 不在预设里的（将来新工具）追加在后面，不丢
  for (const [label, c] of Object.entries(cats)) {
    if (CATEGORY_ORDER.includes(label)) continue
    todayCats.push({
      label,
      count: c.count || 0,
      cost: costFromBuckets(c, m),
      tokens: c.missPeak + c.missOff + c.hitPeak + c.hitOff + c.outPeak + c.outOff,
      active: true,
    })
  }
  // 顺序固定，不按花费重排（漏出来的未知类目留在最后）

  const byKind = {}
  for (const s of sessions) {
    const a = (byKind[s.kind] ||= { calls: 0, tokens: 0, cost: 0 })
    a.calls += s.calls
    a.tokens += s.tokens
    a.cost += s.cost
  }

  const last = agg.lastUsage
  const bal = balCache
  let lastCost = null
  let lastTier = null
  if (last) {
    const peak = prices.tierOf(last.time) === 'peak'
    lastTier = peak ? '高峰' : '空闲'
    const missTok = last.input + last.cacheWrite
    lastCost = costFromBuckets(
      {
        missPeak: peak ? missTok : 0,
        missOff: peak ? 0 : missTok,
        hitPeak: peak ? last.cacheRead : 0,
        hitOff: peak ? 0 : last.cacheRead,
        outPeak: peak ? last.output : 0,
        outOff: peak ? 0 : last.output,
      },
      m
    )
  }

  return {
    ok: true,
    at: new Date(now).toLocaleString('sv-SE'),
    model: prices.model,
    currency: prices.currency,
    price: m,
    today,
    // 给前端一个扁平的账户视图，别让它去猜嵌套
    bal: bal.data
      ? {
          CNY: bal.data.balance.CNY ?? null,
          bonusCNY: bal.data.bonus.CNY ?? 0,
          spentCNY: bal.data.spent.CNY ?? 0,
        }
      : null,
    balError: bal.error || null,
    balAt: bal.at ? new Date(bal.at).toLocaleString('sv-SE') : null,
    todayRow: rowOf(today),
    todayHours,
    // 高峰时段（给图表画背景色带用），来自 price.json 的 peak.windows
    peakBands: (prices.peak && prices.peak.windows ? prices.peak.windows : []).map(([start, end]) => ({ start, end })),
    todayCats,
    days7,
    sessions,
    byKind,
    last,
    lastCost,
    lastTier,
  }
}

// ============================================================
// cordis 插件
// ============================================================
export const name = 'usage-panel'
export const inject = ['webServer']

export function apply(ctx) {
  const connection = ctx.get('connection')

  const allow = (req, res) => {
    if (!connection || typeof connection.requestRejection !== 'function') return true
    let rejection
    try {
      rejection = connection.requestRejection(req)
    } catch {
      rejection = 503
    }
    if (rejection === undefined) return true
    res.writeHead(rejection, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(rejection === 401 ? 'dsh web authentication required\n' : 'forbidden\n')
    return false
  }

  const sendJson = (res, code, data) => {
    const body = JSON.stringify(data)
    res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'Content-Length': Buffer.byteLength(body),
    })
    res.end(body)
  }

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: '/usage-panel/summary',
        async handler(req, res) {
          if (!allow(req, res)) return
          if (req.method !== 'GET' && req.method !== 'HEAD') {
            res.writeHead(405, { Allow: 'GET, HEAD' })
            res.end()
            return
          }
          const force = new URL(req.url ?? '/', 'http://127.0.0.1').searchParams.get('force') === '1'
          try {
            await fetchBalance(ctx, force)
            if (req.method === 'HEAD') {
              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
              res.end()
              return
            }
            sendJson(res, 200, buildSummary())
          } catch (e) {
            sendJson(res, 500, { ok: false, error: e instanceof Error ? e.message : String(e) })
          }
        },
      }),
    'usage-panel: summary route'
  )
}
