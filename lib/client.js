/**
 * dsh-budget-bar —— 浏览器半边
 *
 * 必须是「普通副作用脚本」：加载时调 window.__ModuleLoader__.load({ id, factory })。
 * 不能有顶层 import/export —— react 从 factory 的 require 里取。
 *
 * 挂在 conversation.composer.dock（输入框正下方那一行，宿主自己的统计药丸也在那儿）。
 * 数据来自同源路由 /usage-panel/summary，**不经过模型，不烧 token**。
 */
;(() => {
  const ID = 'dsh-budget-bar'
  if (!window.__ModuleLoader__) {
    console.warn('[usage-panel] __ModuleLoader__ 不存在，客户端插件没挂上')
    return
  }

  const CSS = `
/* 跟宿主的统计行（上下文 · 缓存命中）并排，不另起一行、不折三行。
   所以：不加 flex-wrap，也不把宿主的统计行挤成 100% 宽，自己只占内容宽度。
   缓存命中那项不从宿主那里抢 —— 它那行本来就有，重复显示是噪音。 */
/* 折叠态：一行气泡，跟在宿主「上下文 · 缓存命中」后面（不抢它的位置，也不重复它的数）。 */
.dshup-wrap { position: relative; flex: 0 1 auto; order: 9999; display: inline-flex; justify-content: center; min-width: 0; max-width: 100% }
.dshup-inner { display: flex; flex-direction: column; align-items: center; max-width: 100%; min-width: 0 }

.dshup-bar {
  display: inline-flex; align-items: center; justify-content: space-between;
  gap: 22px;
  min-width: min(430px, 100%); max-width: 100%; box-sizing: border-box;
  padding: 8px 16px; min-height: 34px; box-sizing: border-box; border-radius: 999px;
  font-size: 12px; line-height: 1.6;
  color: inherit;
  background: var(--dsh-input-bg, rgba(127,127,127,.10));
  border: 1px solid var(--dsh-border, rgba(127,127,127,.22));
  cursor: pointer; user-select: none; white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.dshup-group { display: inline-flex; align-items: center; gap: 18px; min-width: 0 }
.dshup-group-right { gap: 10px; flex: 0 0 auto }
.dshup-bar:hover { background: var(--dsh-input-bg-hover, rgba(127,127,127,.16)) }
.dshup-dot { width: 6px; height: 6px; border-radius: 50%; background: #3fb950; flex: 0 0 auto }
.dshup-dot.warn { background: #d29922 }
.dshup-dot.bad { background: #f85149 }
.dshup-k { opacity: .58; margin-right: 3px }
.dshup-v { font-weight: 600 }
.dshup-v.cost { color: #f0883e }
.dshup-muted { opacity: .45; font-size: 11px }
.dshup-refresh {
  border: 0; background: transparent; color: inherit; cursor: pointer;
  font-size: 13px; line-height: 1; padding: 2px 2px; opacity: .55; border-radius: 6px;
}
.dshup-refresh:hover { opacity: 1 }
.dshup-spin { animation: dshup-spin .8s linear infinite; display: inline-block }
@keyframes dshup-spin { from { transform: rotate(0) } to { transform: rotate(360deg) } }

/* 展开的卡片：左右跟输入框卡（[data-composer-card]）齐平，悬浮在输入框上方。
   左右位置由 JS 实测后写进 inline style；不占 dock 高度，否则宿主的统计行会被顶下去。 */
.dshup-card {
  position: fixed; z-index: 60;
  max-height: min(62vh, 560px); overflow: auto;
  padding: 48px 24px 18px; border-radius: 14px;
  /* 底板要够实：太透会把后面的对话透出来，字压字看不清。优先用宿主自己的面板色 */
  background: var(--dsh-bg-elevated, var(--dsh-panel-bg, light-dark(rgba(249,250,252,.97), rgba(24,27,33,.97))));
  border: 1px solid var(--dsh-border, rgba(127,127,127,.28));
  box-shadow: 0 16px 40px rgba(0,0,0,.38), 0 2px 6px rgba(0,0,0,.18);
  font-size: 12px; color: inherit; text-align: left;
  font-variant-numeric: tabular-nums;
}

/* 右上角操作组（样张里「更新时间 + 刷新」就在这个位置） */
.dshup-tools { position: absolute; top: 12px; right: 16px; display: flex; align-items: center; gap: 8px }
.dshup-btn {
  display: inline-flex; align-items: center; gap: 4px;
  border: 1px solid var(--dsh-border, rgba(127,127,127,.28)); background: transparent; color: inherit;
  border-radius: 8px; padding: 3px 9px; font-size: 12px; line-height: 1.35; cursor: pointer;
}
.dshup-btn:hover { background: rgba(127,127,127,.12) }
.dshup-btn.primary { border-color: #2f81f7; color: #58a6ff; background: rgba(47,129,247,.12) }
.dshup-btn.primary:hover { background: rgba(47,129,247,.2) }

/* 头部：左余额大字、右七天柱 */
.dshup-head { display: flex; align-items: flex-start; gap: 18px }
.dshup-bal { flex: 0 0 196px; min-width: 0 }
.dshup-cap { font-size: 11.5px; opacity: .55; margin-bottom: 4px }
.dshup-big { font-size: 34px; font-weight: 700; line-height: 1.15; letter-spacing: -.5px }
/* 这行故意拆成两段：赠送/累计一行，「余额取于」另起一行 —— 挤一行会把左列撑宽、吃掉图表的地方 */
.dshup-cap2 { font-size: 11.5px; opacity: .55; margin-top: 7px; line-height: 1.55; white-space: nowrap }
.dshup-cap3 { font-size: 11.5px; opacity: .45; margin-top: 2px; line-height: 1.55; white-space: nowrap }
.dshup-chart { flex: 1 1 auto; min-width: 0 }
.dshup-chart-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px }
.dshup-legend { display: inline-flex; align-items: center; gap: 5px; font-size: 11px; opacity: .5 }
.dshup-lg { display: inline-block; width: 8px; height: 8px; border-radius: 2px; background: #4f7cff; opacity: .85 }
.dshup-lg { background: #4f7cff }
.dshup-lg.hit { background: #4f7cff }
.dshup-lg.miss { background: #f0883e; margin-left: 10px }
.dshup-lg.out { background: #3fb950 }
.dshup-lg.band { background: rgba(240,136,62,.25); border: 1px dashed rgba(240,136,62,.6); margin-left: 10px }

/* 会话行可点开看花费来源 */
.dshup-rowbtn { cursor: pointer; border-radius: 6px }
.dshup-rowbtn:hover { background: rgba(127,127,127,.10) }
/* 明显的下拉小图标：带方框的 ▸/▾，不再是一个灰三角 */
.dshup-caret {
  width: 14px; height: 14px; flex: 0 0 auto;
  display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid currentColor; border-radius: 4px;
  opacity: .5; font-size: 9px; line-height: 1;
}
.dshup-rowbtn:hover .dshup-caret { opacity: .9 }
.dshup-detail { grid-column: 1 / -1; padding: 8px 0 10px 20px; font-size: 11.5px; display: flex; flex-direction: column; gap: 5px }
.dshup-dhead { display: flex; align-items: baseline; gap: 10px; margin-bottom: 2px }
.dshup-dhead > b { font-size: 11.5px; opacity: .85 }
.dshup-prow { display: grid; grid-template-columns: 92px 96px 88px 1fr; align-items: center; gap: 10px }
.dshup-pname { display: inline-flex; align-items: center; gap: 6px; opacity: .85 }
.dshup-plg { display: inline-block; width: 7px; height: 7px; border-radius: 2px }
.dshup-plg.hit, .dshup-pbar > i.hit { background: #4f7cff }
.dshup-plg.miss, .dshup-pbar > i.miss { background: #f0883e }
.dshup-plg.out, .dshup-pbar > i.out { background: #3fb950 }
.dshup-ptok { opacity: .5; text-align: right }
.dshup-pcost { text-align: right; font-weight: 600; color: #f0883e }
.dshup-pbar { height: 5px; border-radius: 3px; background: rgba(127,127,127,.16); overflow: hidden }
.dshup-pbar > i { display: block; height: 100%; border-radius: 3px; opacity: .85 }
.dshup-part { display: inline-flex; align-items: baseline; gap: 6px; opacity: .82 }
.dshup-part > b { opacity: .55; font-weight: 600 }
.dshup-part > em { font-style: normal; color: #f0883e; font-weight: 600 }

/* 未到的小时：留位置，但压得很淡，横轴不随当前时间伸缩 */
.dshup-barday.future { opacity: .22 }
.dshup-barday.future .dshup-stack { background: rgba(127,127,127,.45) }

/* 今天钱花在哪 */
.dshup-seg { display: inline-flex; border: 1px solid var(--dsh-border, rgba(127,127,127,.28)); border-radius: 8px; overflow: hidden }
.dshup-segbtn { border: 0; background: transparent; color: inherit; cursor: pointer; font-size: 11.5px; line-height: 1.4; padding: 3px 9px; opacity: .55 }
.dshup-segbtn:hover { opacity: .85 }
.dshup-segbtn.on { background: rgba(79,124,255,.18); color: #6aa7ff; opacity: 1 }
.dshup-segbtn + .dshup-segbtn { border-left: 1px solid var(--dsh-border, rgba(127,127,127,.22)) }
.dshup-cats { display: flex; flex-direction: column; gap: 7px }
.dshup-cat.idle { opacity: .38 }
.dshup-cat { display: grid; grid-template-columns: 104px 54px 62px 1fr 88px; align-items: center; gap: 10px; font-size: 12px }
.dshup-cat-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
.dshup-cat-count, .dshup-cat-tok { opacity: .55; font-size: 11.5px; text-align: right }
.dshup-cat-bar { height: 6px; border-radius: 3px; background: rgba(127,127,127,.16); overflow: hidden }
.dshup-cat-bar > i { display: block; height: 100%; border-radius: 3px; background: linear-gradient(90deg, #4f7cff, #6aa7ff); opacity: .8 }
.dshup-cat-cost { text-align: right; font-weight: 600; color: #f0883e }
.dshup-foot { margin-top: 12px; font-size: 11.5px; opacity: .45 }

.dshup-row { display: flex; align-items: baseline; gap: 10px; padding: 7px 0 }
.dshup-row > .dshup-label { flex: 0 0 62px; font-weight: 600; opacity: .9 }
.dshup-row > .dshup-desc { flex: 1 1 auto; min-width: 0; opacity: .62; overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
.dshup-row > .dshup-amount { flex: 0 0 auto; font-weight: 600 }
.dshup-sep { height: 1px; background: rgba(127,127,127,.14); margin: 16px 0 }
.dshup-h { display: flex; align-items: center; gap: 10px; margin: 2px 0 10px }
/* 分区头：小标题 + 右侧延伸的细线，一眼看出这是新的一段 */
.dshup-sec { display: flex; align-items: center; gap: 10px; margin: 18px 0 10px; font-size: 12.5px; font-weight: 700; letter-spacing: .3px }
.dshup-sec > b { font-size: 12.5px }
.dshup-sec::after { content: ''; flex: 1 1 auto; height: 1px; background: rgba(127,127,127,.18) }
.dshup-h > b { font-size: 12.5px }
.dshup-tbl { display: grid; grid-template-columns: 1fr 78px 96px 84px 96px; gap: 9px 10px; align-items: baseline }
.dshup-tbl > .n { text-align: right }
.dshup-th { opacity: .45; font-size: 11px }
.dshup-name { display: flex; align-items: center; gap: 6px; min-width: 0 }
.dshup-name > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
.dshup-note { grid-column: 1 / -1; opacity: .55; font-size: 11px; padding-left: 12px }
.dshup-empty { opacity: .45; padding: 4px 0 }
.dshup-bars { position: relative; display: grid; grid-template-columns: repeat(24, minmax(0, 1fr)); column-gap: 5px; align-items: end; height: 128px; margin: 2px 0 0; padding: 0; border-bottom: 1px solid var(--dsh-border, rgba(127,127,127,.22)) }
.dshup-barday { grid-row: 1; position: relative; z-index: 1; cursor: pointer; border-radius: 4px 4px 0 0; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; gap: 4px; min-width: 0; height: 100% }
.dshup-barval { font-size: 10.5px; opacity: .55; line-height: 1; white-space: nowrap }
/* 刻度行：和柱子同一套 24 列模板，所以正对每根柱 */
.dshup-ticks { display: grid; grid-template-columns: repeat(24, minmax(0, 1fr)); column-gap: 5px; height: 15px; margin-top: 3px }
.dshup-tick { font-size: 9.5px; opacity: .45; text-align: center; line-height: 15px }
/* 柱子数据浮窗 */
.dshup-tip { position: absolute; bottom: calc(100% + 6px); transform: translateX(-50%); z-index: 6; min-width: 170px; padding: 7px 10px; border-radius: 9px; background: var(--dsh-bg-elevated, var(--dsh-panel-bg, light-dark(rgba(250,250,252,.99), rgba(20,23,28,.99)))); border: 1px solid var(--dsh-border, rgba(127,127,127,.3)); box-shadow: 0 10px 28px rgba(0,0,0,.35); font-size: 11.5px; line-height: 1.6; pointer-events: none; white-space: nowrap }
.dshup-tip-time { opacity: .6 }
.dshup-tip-cost { font-size: 15px; font-weight: 700; color: #f0883e; line-height: 1.35 }
.dshup-tip-row { display: flex; align-items: center; gap: 4px; opacity: .78 }
.dshup-stack { display: flex; flex-direction: column-reverse; justify-content: flex-start; width: 100%; max-width: 15px; border-radius: 2px; overflow: hidden; transition: max-width .12s ease }
/* 整列都是热区：悬停时整列泛底、柱子撑满列宽、金额强制显示 —— 细柱子不好点就是这个原因 */
.dshup-barday:hover { background: rgba(127,127,127,.12) }
.dshup-barday:hover .dshup-stack { max-width: 100% }
.dshup-barday:hover .dshup-barval { opacity: 1; color: #f0883e }
.dshup-stack > i { display: block; width: 100% }
.dshup-stack > i.hit { background: #4f7cff; opacity: .85 }
.dshup-stack > i.miss { background: #f0883e; opacity: .95 }
.dshup-stack > i.out { background: #3fb950; opacity: .85 }
.dshup-band { grid-row: 1; align-self: stretch; z-index: 0; background: rgba(240,136,62,.09); border-left: 1px dashed rgba(240,136,62,.32); border-right: 1px dashed rgba(240,136,62,.32); pointer-events: none }



/* 窄屏只留余额和上一轮，别把宿主那行挤变形 */
@media (max-width: 820px) { .dshup-opt { display: none } }
@media (max-width: 560px) { .dshup-bar { gap: 7px; padding: 2px 8px; font-size: 11px } }
`

  window.__ModuleLoader__.load({
    id: ID,
    factory(require) {
      const React = require('react')
      const { useState, useEffect, useRef } = React
      const el = React.createElement
      /** 卡片用 portal 挂到 body 上：这样 position:fixed 一定以视口为准，
       *  不会被祖先的 transform / filter 拽成“相对某个盒子定位”。 */
      let portal = null
      try {
        const reactDom = require('react-dom')
        if (reactDom && typeof reactDom.createPortal === 'function') portal = reactDom.createPortal
      } catch {
        portal = null
      }
      /** 只在三种时候拉数：
       *  1. 每次输出结束 —— 宿主的统计行（[data-composer-stats]）一变就说明这轮完了，拿它当信号，
       *     不靠高频轮询去发现
       *  2. 每 5 分钟兜底一次（万一统计行不在或没变）
       *  3. 页面从后台切回来，立刻补一次
       *  急的时候点 ↻。
       */
      const POLL_MS = 300000
      const WATCH_MS = 1500

      const money = (n, d = 2) => (typeof n === 'number' && Number.isFinite(n) ? '¥' + n.toFixed(d) : '—')
      const compact = (n) => {
        if (typeof n !== 'number' || !Number.isFinite(n)) return '—'
        if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B'
        if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M'
        if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k'
        return String(n)
      }
      const ago = (sec) => (sec < 3 ? '刚刚' : sec < 60 ? sec + ' 秒前' : Math.floor(sec / 60) + ' 分钟前')
      const pct = (n) => (typeof n === 'number' && Number.isFinite(n) ? n.toFixed(1) + '%' : '—')

      function installCss() {
        if (document.getElementById(ID + '-css')) return () => {}
        const style = document.createElement('style')
        style.id = ID + '-css'
        style.textContent = CSS
        document.head.appendChild(style)
        return () => style.remove()
      }

      function Row({ label, desc, amount, strong }) {
        return el(
          'div',
          { className: 'dshup-row' },
          el('div', { className: 'dshup-label' }, label),
          el('div', { className: 'dshup-desc', title: desc }, desc),
          el('div', { className: 'dshup-amount', style: strong ? { color: '#f0883e' } : undefined }, amount)
        )
      }

      function Card({ data, onClose, bottom, box, onRefresh, busy, innerRef }) {
        const bal = data.bal || {}
        const m = data.price || {}
        const maxHourTokens = Math.max(1, ...(data.todayHours || []).map((h) => h.tokens || 0))
        const maxHourCost = Math.max(0.000001, ...(data.todayHours || []).map((h) => h.cost || 0))
        // 鼠标浮到哪根柱子上（自己画浮窗，不靠浏览器 title）
        const [hoverHour, setHoverHour] = useState(null)
        const maxCatCost = Math.max(0.000001, ...(data.todayCats || []).map((c) => c.cost || 0))
        // 排序：默认按花费（花得多的在上），另一档保持服务端给的固定分类顺序
        const [catSort, setCatSort] = useState('cost')
        const catsView =
          catSort === 'fixed'
            ? data.todayCats || []
            : [...(data.todayCats || [])].sort((a, b) => b.cost - a.cost || b.count - a.count)
        // 点会话行展开「花费来源」；一次只开一个
        const [openKey, setOpenKey] = useState(null)
        const days7Cost = data.days7.reduce((s, d) => s + d.cost, 0)
        const days7Tokens = data.days7.reduce((s, d) => s + d.tokens, 0)
        const top2 = data.days7.slice().sort((a, b) => b.cost - a.cost).slice(0, 2)
        const top2Sum = top2.reduce((s, d) => s + d.cost, 0)
        const ttlMin = Math.max(1, Math.round((data.balanceTtlMs || 600000) / 60000))
        const exact = (n) => (typeof n === 'number' && Number.isFinite(n) ? n.toLocaleString('en-US') : '—')

        return el(
          'div',
          {
            ref: innerRef,
            className: 'dshup-card',
            style: {
              bottom: (bottom || 96) + 'px',
              left: box ? box.left + 'px' : '24px',
              right: box ? box.right + 'px' : '24px',
            },
            onClick: (e) => e.stopPropagation(),
          },
          // 右上角：更新时间 + 刷新 + 收起（样张里那两颗就在这个位置）
          el(
            'div',
            { className: 'dshup-tools' },
            el('span', { className: 'dshup-muted' }, (data.at || '').slice(-8) + ' 更新'),
            el(
              'button',
              {
                className: 'dshup-btn primary',
                title: '立即刷新（绕过余额缓存）',
                onClick: (e) => {
                  e.stopPropagation()
                  if (onRefresh) onRefresh()
                },
              },
              el('span', { className: busy ? 'dshup-spin' : '' }, '↻'),
              ' 刷新'
            ),
            el(
              'button',
              {
                className: 'dshup-btn',
                title: '收起',
                onClick: (e) => {
                  e.stopPropagation()
                  if (onClose) onClose()
                },
              },
              '×'
            )
          ),

          // 头部：左边余额大字，右边今天按小时的柱
          el(
            'div',
            { className: 'dshup-head' },
            el(
              'div',
              { className: 'dshup-bal' },
              el('div', { className: 'dshup-cap' }, '可用余额'),
              el('div', { className: 'dshup-big' }, money(bal.CNY)),
              el(
                'div',
                { className: 'dshup-cap2' },
                data.balError
                  ? '读取失败：' + data.balError
                  : '赠送 ' + money(bal.bonusCNY || 0) + '　·　平台累计支出 ' + money(bal.spentCNY || 0)
              ),
              data.balError || !data.balAt
                ? null
                : el('div', { className: 'dshup-cap3' },
                    '余额取于 ' + String(data.balAt).slice(-8) + '（' + ttlMin + ' 分钟一刷）')
            ),
            el(
              'div',
              { className: 'dshup-chart' },
              el(
                'div',
                { className: 'dshup-chart-head' },
                el('span', { className: 'dshup-cap' }, '今天每小时（0–23 点全部预留，柱高=token，柱顶=花费）'),
                el(
                  'span',
                  { className: 'dshup-legend' },
                  el('i', { className: 'dshup-lg hit' }),
                  '缓存读',
                  el('i', { className: 'dshup-lg miss' }),
                  '未命中',
                  el('i', { className: 'dshup-lg out' }),
                  '输出',
                  el('i', { className: 'dshup-lg band' }),
                  '高峰时段'
                )
              ),
              el(
                'div',
                { className: 'dshup-bars' },
                // 高峰时段用背景色带标出来，不再拿柱子颜色表示。
                // 2026-11-07：不再直接画 price.json 的窗口 —— 那只代表「工作日的 9-12、14-18」，
                // 周末/节假日那些小时其实都是空闲档，画了黄底反而误导。
                // 这里按 hourly 数据里的 peak 标记连成区间，只给真正的高峰小时上底色。
                (data.todayHours || [])
                  .reduce((acc, h) => {
                    if (!h.peak) return acc
                    const last = acc[acc.length - 1]
                    if (last && last.end === h.hour) last.end = h.hour + 1
                    else acc.push({ start: h.hour, end: h.hour + 1 })
                    return acc
                  }, [])
                  .map((b) =>
                    el('div', {
                      className: 'dshup-band',
                      key: 'band-' + b.start,
                      style: { gridColumn: (b.start + 1) + ' / ' + (b.end + 1) },
                      title: '高峰时段 ' + b.start + ':00–' + b.end + ':00（缓存未命中 ¥2/M）',
                    })
                  ),
                (data.todayHours || []).map((h) => {
                  const total = Math.max(1, h.tokens || 0)
                  const full = Math.max(2, Math.round((h.tokens / maxHourTokens) * 110))
                  const hitH = Math.round((Math.max(0, h.hitTokens || 0) / total) * full)
                  const missH = Math.round((Math.max(0, h.missTokens || 0) / total) * full)
                  const outH = Math.max(0, full - hitH - missH)
                  return el(
                    'div',
                    {
                      className: 'dshup-barday' + (h.future ? ' future' : ''),
                      key: h.hour,
                      // 显式占列：不这样的话色带占住的格子会把柱子挤到第二行
                      style: { gridColumn: h.hour + 1 },
                      onMouseEnter: () => setHoverHour(h.hour),
                      onMouseLeave: () => setHoverHour((cur) => (cur === h.hour ? null : cur)),
                      title:
                        String(h.hour).padStart(2, '0') + ':00　' + money(h.cost, 3) + '　' +
                        compact(h.tokens) + ' tokens（缓存读 ' + compact(h.hitTokens || 0) +
                        ' / 未命中 ' + compact(h.missTokens || 0) + ' / 输出 ' + compact(h.outTokens || 0) + '）' +
                        (h.peak ? '　高峰档' : '　空闲档'),
                    },
                    el('div', { className: 'dshup-barval' },
                      // 只给「够大」的小时标金额，否则相邻两根会叠字
                      h.cost >= Math.max(0.05, maxHourCost * 0.3) ? money(h.cost, 2) : ''
                    ),
                    el(
                      'div',
                      { className: 'dshup-stack', style: { height: h.future ? '2px' : full + 'px' } },
                      hitH > 0 ? el('i', { className: 'hit', style: { height: hitH + 'px' } }) : null,
                      missH > 0 ? el('i', { className: 'miss', style: { height: missH + 'px' } }) : null,
                      outH > 0 ? el('i', { className: 'out', style: { height: outH + 'px' } }) : null
                    )
                  )
                }),
              // 鼠标浮窗：自己画。浏览器自带的 title 要等一秒、还只显示一行，容易被当成没反应
              hoverHour !== null && data.todayHours && data.todayHours[hoverHour]
                ? (() => {
                    const h = data.todayHours[hoverHour]
                    // 贴在「这根柱子顶上」，并且横向夹住边界 —— 0 点和 23 点不会跑到卡片外面
                    const barH = h.future ? 2 : Math.max(2, Math.round((h.tokens / maxHourTokens) * 110))
                    const centerPct = ((h.hour + 0.5) / 24) * 100
                    return el(
                      'div',
                      {
                        className: 'dshup-tip',
                        style: {
                          left: 'clamp(92px, ' + centerPct.toFixed(2) + '%, calc(100% - 92px))',
                          bottom: Math.min(118, Math.max(4, barH) + 8) + 'px',
                        },
                      },
                      el('div', { className: 'dshup-tip-time' },
                        String(h.hour).padStart(2, '0') + ':00–' + String(h.hour).padStart(2, '0') + ':59' +
                          (h.peak ? '　高峰档' : '　空闲档')
                      ),
                      el('div', { className: 'dshup-tip-cost' }, money(h.cost, 4)),
                      el('div', { className: 'dshup-tip-row' },
                        el('i', { className: 'dshup-lg hit' }), '缓存读', compact(h.hitTokens || 0),
                        el('i', { className: 'dshup-lg miss' }), '未命中', compact(h.missTokens || 0),
                        el('i', { className: 'dshup-lg out' }), '输出', compact(h.outTokens || 0)
                      ),
                      el('div', { className: 'dshup-tip-row' },
                        '合计 ' + compact(h.tokens) + ' tokens　·　' + (h.calls || 0) + ' 次输出'
                      )
                    )
                  })()
                : null
              ),
              // 刻度另起一行，跟柱子共用同一套 24 列网格 —— 这样每个刻度正对它的柱子，
              // 柱子也能落到底线上（原来刻度挤在柱子里，柱子永远悬空 10px）
              el(
                'div',
                { className: 'dshup-ticks' },
                (data.todayHours || []).map((h) =>
                  el(
                    'span',
                    { className: 'dshup-tick', key: 'tick-' + h.hour, style: { gridColumn: h.hour + 1 } },
                    h.hour % 3 === 0 ? String(h.hour) : ''
                  )
                )
              )
            )
          ),

          el('div', { className: 'dshup-sec' }, '今日概览'),
          el(Row, {
            label: '今日',
            desc:
              (data.todayRow.calls || 0) + ' 次输出 / ' + (data.todayRow.turns || 0) + ' 轮　' +
              compact(data.todayRow.tokens) + ' tokens　缓存命中 ' + pct(data.todayRow.cacheHitPct),
            amount: money(data.todayRow.cost, 3),
          }),
          el(Row, {
            label: '上一轮',
            desc: data.last
              ? new Date(data.last.time).toLocaleTimeString('sv-SE') + ' ' + (data.lastTier || '') + '　' +
                exact(data.last.total) + ' tokens　缓存命中 ' +
                pct((data.last.cacheRead / (data.last.total || 1)) * 100)
              : '还没有记录',
            amount: data.lastCost === null ? '—' : money(data.lastCost, 4),
            strong: true,
          }),
          el(Row, {
            label: '近 7 天',
            desc:
              data.days7[0].day + ' 至今　' + compact(days7Tokens) + ' tokens　其中 ' +
              top2.map((d) => d.day.slice(5)).join('、') + ' 两天占 ' + money(top2Sum, 0),
            amount: money(days7Cost, 2),
          }),
          el(Row, {
            label: '计价口径',
            desc:
              data.model + ' · 高峰 ¥' + (m.cacheHit && m.cacheHit.peak) + ' / ¥' + (m.cacheMiss && m.cacheMiss.peak) +
              ' / ¥' + (m.output && m.output.peak) + ' 每百万（命中/未命中/输出）· 按每笔发生时刻定峰谷',
            amount: '官方价目页',
          }),

          el('div', { className: 'dshup-sep' }),
          el(
            'div',
            { className: 'dshup-sec' },
            el('b', null, '今天按会话'),
            el('span', { className: 'dshup-muted' }, '同一个号被退休过的几代会话合在一起算')
          ),
          data.sessions.length === 0
            ? el('div', { className: 'dshup-empty' }, '今天还没有输出')
            : el(
                'div',
                { className: 'dshup-tbl' },
                el('div', { className: 'dshup-th' }, '会话'),
                el('div', { className: 'dshup-th n' }, '输出次数'),
                el('div', { className: 'dshup-th n' }, 'tokens'),
                el('div', { className: 'dshup-th n' }, '缓存命中'),
                el('div', { className: 'dshup-th n' }, '花费'),
                data.sessions.map((s) => {
                  const open = openKey === s.key
                  const rows = [
                    el(
                      'div',
                      {
                        className: 'dshup-name dshup-rowbtn',
                        key: s.key + '-n',
                        title: '点开看花费来源',
                        onClick: (e) => {
                          e.stopPropagation()
                          setOpenKey(open ? null : s.key)
                        },
                      },
                      el('span', { className: 'dshup-caret' }, open ? '▾' : '▸'),
                      el('i', {
                        className: 'dshup-dot' + (s.cacheHitPct < 85 ? ' warn' : ''),
                        style: { width: '5px', height: '5px', display: 'inline-block' },
                      }),
                      el('span', { title: s.label }, s.label)
                    ),
                    el('div', { className: 'n', key: s.key + '-c' }, String(s.calls)),
                    el('div', { className: 'n', key: s.key + '-t' }, compact(s.tokens)),
                    el('div', { className: 'n', key: s.key + '-h' }, pct(s.cacheHitPct)),
                    el('div', { className: 'n', key: s.key + '-m', style: { color: '#f0883e' } }, money(s.cost, 4)),
                  ]
                  if (!open) return rows

                  const p = s.parts || {}
                  const maxPart = Math.max(
                    (p.miss && p.miss.cost) || 0,
                    (p.hit && p.hit.cost) || 0,
                    (p.out && p.out.cost) || 0,
                    0.000001
                  )
                  // 一行一类：类别 / tokens / 钱 / 占比条 —— 对齐了才看得清是谁在花钱
                  const partRow = (label, k, cls) => {
                    const d = p[k]
                    if (!d) return null
                    return el(
                      'div',
                      { className: 'dshup-prow', key: s.key + '-' + k },
                      el('span', { className: 'dshup-pname' },
                        el('i', { className: 'dshup-plg ' + cls }),
                        label
                      ),
                      el('span', { className: 'dshup-ptok' }, compact(d.tokens) + ' tokens'),
                      el('span', { className: 'dshup-pcost' }, money(d.cost, 4)),
                      el('span', { className: 'dshup-pbar' },
                        el('i', {
                          className: cls,
                          style: { width: Math.max(2, Math.round((d.cost / maxPart) * 100)) + '%' },
                        })
                      )
                    )
                  }

                  rows.push(
                    el(
                      'div',
                      { className: 'dshup-detail', key: s.key + '-detail' },
                      el(
                        'div',
                        { className: 'dshup-dhead' },
                        el('b', null, '花费来源'),
                        el('span', { className: 'dshup-muted' },
                          s.calls + ' 步　·　工具 ' + (s.tools || 0) + ' 次　·　合计 ' + money(s.cost, 4))
                      ),
                      partRow('未命中', 'miss', 'miss'),
                      partRow('缓存读', 'hit', 'hit'),
                      partRow('输出', 'out', 'out')
                    )
                  )
                  return rows
                })
              ),

          el('div', { className: 'dshup-sep' }),
          el(
            'div',
            { className: 'dshup-sec' },
            el('b', null, '今天钱花在哪'),
            el('span', { className: 'dshup-muted' }, '一步里叫了几个工具就均摊几份'),
            // 排序切换：默认按花费；另一个保持固定分类顺序（位置每天不变）
            el(
              'span',
              { className: 'dshup-seg', style: { marginLeft: 'auto' } },
              el(
                'button',
                {
                  className: 'dshup-segbtn' + (catSort === 'cost' ? ' on' : ''),
                  onClick: (e) => {
                    e.stopPropagation()
                    setCatSort('cost')
                  },
                },
                '按花费'
              ),
              el(
                'button',
                {
                  className: 'dshup-segbtn' + (catSort === 'fixed' ? ' on' : ''),
                  onClick: (e) => {
                    e.stopPropagation()
                    setCatSort('fixed')
                  },
                },
                '固定分类'
              )
            )
          ),
          el(
            'div',
            { className: 'dshup-cats' },
            catsView.map((c) =>
              el(
                'div',
                { className: 'dshup-cat' + (c.count ? '' : ' idle'), key: c.label },
                el('span', { className: 'dshup-cat-name' }, c.label),
                el('span', { className: 'dshup-cat-count' }, c.count + ' 笔'),
                el('span', { className: 'dshup-cat-tok' }, compact(c.tokens)),
                el(
                  'span',
                  { className: 'dshup-cat-bar' },
                  el('i', {
                    style: {
                      width: Math.max(2, Math.round((c.cost / Math.max(0.000001, maxCatCost)) * 100)) + '%',
                    },
                  })
                ),
                el('span', { className: 'dshup-cat-cost' }, money(c.cost, 4))
              )
            ),
            data.todayCats && data.todayCats.length === 0
              ? el('div', { className: 'dshup-empty' }, '今天还没有记录')
              : null
          ),
          el(
            'div',
            { className: 'dshup-foot' },
            '今日合计 ' + money(data.todayRow.cost, 4) + '　·　' + data.model + ' 高峰 ¥' +
              (m.cacheHit && m.cacheHit.peak) + '/¥' + (m.cacheMiss && m.cacheMiss.peak) + '/¥' + (m.output && m.output.peak) + ' 每百万'
          )
        )
      }

      function Panel() {
        const [data, setData] = useState(null)
        const [error, setError] = useState('')
        // 先按展开态起（他要在界面上看排版），点「收起」或 × 收起来
        const [open, setOpen] = useState(true)
        const [busy, setBusy] = useState(false)
        const [fetchedAt, setFetchedAt] = useState(0)
        const [tick, setTick] = useState(Date.now())
        const [anchorBottom, setAnchorBottom] = useState(null)
        const [box, setBox] = useState(null)
        const alive = useRef(true)
        const wrapRef = useRef(null)
        const cardRef = useRef(null)

        /** 展开卡片的左右边界 = 输入框卡（[data-composer-card]）左右各外扩 24px。
         *  为什么外扩：跟输入框齐平时，左边「余额取于…」那行太挤、图表也窄；
         *  两边各让一点，图表就有地方了。窗口太窄时自动收回 8px 边距。 */
        const measureBox = () => {
          const card = document.querySelector('[data-composer-card]')
          if (!card) return
          const c = card.getBoundingClientRect()
          if (!c.width) return
          const vw = window.innerWidth
          setBox({
            left: Math.round(Math.max(8, c.left - 48)),
            right: Math.round(Math.max(8, vw - c.right - 48)),
          })
        }

        /** 卡片挂在气泡正上方：bottom = 视口底到气泡顶的距离 + 8 */
        const measure = () => {
          const node = wrapRef.current
          if (!node) return
          const rect = node.getBoundingClientRect()
          if (rect && rect.top > 0) setAnchorBottom(Math.round(window.innerHeight - rect.top + 8))
        }

        const toggle = () => {
          if (!open) {
            measure()
            measureBox()
          }
          setOpen((o) => !o)
        }

        // 挂靠位置 / 对齐边界 / 失焦收起：点卡片外面、点输入框、按 Esc 都算
        useEffect(() => {
          if (!open) return undefined
          measure()
          measureBox()
          const t1 = setTimeout(() => {
            measure()
            measureBox()
          }, 400)
          const onResize = () => {
            measure()
            measureBox()
          }
          window.addEventListener('resize', onResize)
          // 点卡片外面就关（捕获阶段，避免被别处 stopPropagation 挡住）
          const onDown = (ev) => {
            const t = ev.target
            if (cardRef.current && cardRef.current.contains(t)) return
            if (wrapRef.current && wrapRef.current.contains(t)) return
            setOpen(false)
          }
          const onKey = (ev) => {
            if (ev.key === 'Escape') setOpen(false)
          }
          document.addEventListener('mousedown', onDown, true)
          document.addEventListener('keydown', onKey, true)
          return () => {
            clearTimeout(t1)
            window.removeEventListener('resize', onResize)
            document.removeEventListener('mousedown', onDown, true)
            document.removeEventListener('keydown', onKey, true)
          }
          // eslint-disable-next-line react-hooks/exhaustive-deps
        }, [open])

        const load = async (force) => {
          if (force) setBusy(true)
          try {
            const res = await fetch('/usage-panel/summary' + (force ? '?force=1' : ''), {
              credentials: 'same-origin',
              cache: 'no-store',
            })
            const json = await res.json()
            if (!alive.current) return
            if (json && json.ok) {
              setData(json)
              setError('')
              setFetchedAt(Date.now())
            } else {
              setError((json && json.error) || '接口返回异常')
            }
          } catch (e) {
            if (alive.current) setError((e && e.message) || String(e))
          } finally {
            if (alive.current && force) setBusy(false)
          }
        }

        useEffect(() => {
          alive.current = true
          const visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden'
          load(false)

          // 2) 5 分钟兜底
          const poll = setInterval(() => {
            if (visible()) load(false)
          }, POLL_MS)

          // “几秒前刷过”的秒针
          const clock = setInterval(() => setTick(Date.now()), 1000)

          // 1) 每次输出结束触发一次：盯宿主统计行的文本变化（它一轮一变），
          //    比高频轮询便宜得多，也不依赖宿主的内部事件
          let lastSignal = ''
          let pending = null
          const watch = setInterval(() => {
            if (!visible()) return
            const node = document.querySelector('[data-composer-stats]')
            const signal = node ? node.textContent || '' : ''
            if (signal && lastSignal && signal !== lastSignal) {
              if (pending) clearTimeout(pending)
              pending = setTimeout(() => {
                pending = null
                load(false)
              }, 1200) // 等这轮的统计落定，别在中间状态抓
            }
            lastSignal = signal
          }, WATCH_MS)

          // 3) 切回前台立刻补一次
          const onVisible = () => {
            if (visible()) load(false)
          }
          document.addEventListener('visibilitychange', onVisible)

          return () => {
            alive.current = false
            clearInterval(poll)
            clearInterval(clock)
            clearInterval(watch)
            if (pending) clearTimeout(pending)
            document.removeEventListener('visibilitychange', onVisible)
          }
          // eslint-disable-next-line react-hooks/exhaustive-deps
        }, [])

        const balCny = data && data.bal ? data.bal.CNY : null
        const dotClass = 'dshup-dot' + (balCny === null || balCny === undefined ? '' : balCny < 3 ? ' bad' : balCny < 10 ? ' warn' : '')
        const secs = fetchedAt ? Math.max(0, Math.round((tick - fetchedAt) / 1000)) : 0

        // 左组 = 数据，右组 = 操作；两组撑在两端，中间留白，不挤成一坨
        const leftParts = []
        leftParts.push(el('i', { className: dotClass, key: 'dot' }))
        if (data) {
          leftParts.push(
            el('span', { key: 'b' }, el('span', { className: 'dshup-k' }, '余额'), el('b', { className: 'dshup-v' }, money(balCny))),
            el('span', { key: 't', className: 'dshup-opt' },
              el('span', { className: 'dshup-k' }, '今日'),
              el('b', { className: 'dshup-v' }, money(data.todayRow.cost, 2))
            ),
            el('span', { key: 'l' },
              el('span', { className: 'dshup-k' }, '上一轮'),
              el('b', { className: 'dshup-v cost' }, data.lastCost === null ? '—' : money(data.lastCost, 4))
            )
          )
        } else {
          leftParts.push(el('span', { className: 'dshup-muted', key: 'wait' }, error ? '读取失败：' + error : '读取用量…'))
        }

        const rightParts = []
        rightParts.push(
          el('button', {
            key: 'refresh',
            className: 'dshup-refresh',
            title: '立即刷新（不等轮询）',
            onClick: (e) => {
              e.stopPropagation()
              load(true)
            },
          }, el('span', { className: busy ? 'dshup-spin' : '' }, '↻'))
        )
        if (fetchedAt) rightParts.push(el('span', { className: 'dshup-muted', key: 'ago' }, ago(secs)))
        rightParts.push(el('span', { className: 'dshup-muted', key: 'more' }, open ? '收起 ›' : '详情 ›'))

        const card = open && data
          ? el(Card, {
              data,
              bottom: anchorBottom,
              box,
              busy,
              innerRef: cardRef,
              onRefresh: () => load(true),
              onClose: () => setOpen(false),
            })
          : null

        return el(
          'div',
          { className: 'dshup-wrap', ref: wrapRef },
          el(
            'div',
            { className: 'dshup-inner' },
            el(
              'div',
              { className: 'dshup-bar', onClick: toggle, title: '余额 / 花费看板（点开明细）' },
              el('span', { className: 'dshup-group', key: 'g-left' }, leftParts),
              el('span', { className: 'dshup-group dshup-group-right', key: 'g-right' }, rightParts)
            ),
            card && portal ? portal(card, document.body) : card
          )
        )
      }

      const inject = ['slots']

      function apply(ctx) {
        ctx.effect(() => installCss(), 'usage-panel: css')
        ctx.slots.inject('conversation.composer.dock', function* () {
          yield ctx.slots.register(
            { name: 'conversation.composer.dock', id: ID, order: 6 },
            () => el(Panel)
          )
        })
      }

      return { name: 'usage-panel', inject, apply }
    },
  })
})()
