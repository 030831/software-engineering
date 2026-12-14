// 발표 시나리오 ①~⑤를 앱의 실제 로직(src/lib)으로 재현하는 시나리오 테스트
import test from 'node:test'
import assert from 'node:assert/strict'
import { viewOf } from '../src/lib/visibility.js'
import { eventsOnDay, minutesInDay, busyIntervalsFor } from '../src/lib/events.js'
import { weekOptions } from '../src/lib/recommend.js'

const WEEK = new Date(2026, 11, 14) // 12/14(월)
const NOW = new Date(2026, 11, 1)
const t = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime()
const iso = (d, h, m = 0) => new Date(2026, 11, d, h, m).toISOString()
const members = ['a', 'b', 'c', 'd'].map((id) => ({ id }))

test('① F-002 공개 범위: 바쁨은 숨김, 팀 공개는 고른 팀에만, 전체 공개는 모두에게', () => {
  assert.equal(viewOf({ visibility: 'busy', team_id: 't1' }, 't1'), 'hidden')
  assert.equal(viewOf({ visibility: 'team', team_id: 't1' }, 't1'), 'full')
  assert.equal(viewOf({ visibility: 'team', team_id: 't1' }, 't2'), 'hidden')
  assert.equal(viewOf({ visibility: 'public', team_id: null }, 't2'), 'full')
})

test('② F-001 하루 시간표: 12/9를 누르면 그날 일정만, 시계에 그릴 분 단위 구간이 나온다', () => {
  const evs = [
    { start: iso(9, 10), end: iso(9, 12), all_day: false },
    { start: iso(9, 15), end: iso(9, 16), all_day: false },
    { start: iso(10, 10), end: iso(10, 11), all_day: false },
  ]
  const day = eventsOnDay(evs, new Date(2026, 11, 9))
  assert.equal(day.length, 2)
  assert.deepEqual(minutesInDay(day[0], new Date(2026, 11, 9)), { from: 600, to: 720 })
})

test('③ F-003 추천: 4명 모두 되는 시간이 1위, 연강 사이 20분 공강보다 앞뒤가 빈 시간이 먼저', () => {
  const busy = { a: [{ start: t(14, 9), end: t(14, 12) }, { start: t(14, 14, 20), end: t(14, 18) }], b: [], c: [], d: [] }
  const opts = weekOptions({ members, busy, weekStart: WEEK, durationMin: 120, now: NOW })
  assert.equal(opts[0].available, 4)
  const s = new Date(opts[0].best.start)
  assert.notEqual(s.getDate() === 14 && s.getHours() === 12, true) // 앞뒤가 빡빡한 12:00–14:00(월)은 1위가 아니다
  assert.ok(opts[0].best.minGap >= 60)
})

test('④ F-003 차선책: 한 명이 그 주 내내 없으면 3/4명 구간을 순서대로 제시', () => {
  const busy = { a: [], b: [], c: [], d: [{ start: t(14, 0), end: t(21, 0) }] }
  const opts = weekOptions({ members, busy, weekStart: WEEK, durationMin: 60, now: NOW })
  assert.ok(opts.length >= 5)
  assert.ok(opts.every((o) => o.available === 3 && o.total === 4))
})

test('⑤ N-001 팀원 가능 시간: 추천 계산에 쓰는 바쁜 구간에는 제목이 없다', () => {
  const state = { teams: [], events: [{ owner_id: 'a', kind: 'personal', visibility: 'busy', title: '병원 진료', start: iso(15, 14), end: iso(15, 15), all_day: false }] }
  const rows = busyIntervalsFor(state, 'a')
  assert.equal(rows.length, 1)
  assert.deepEqual(Object.keys(rows[0]).sort(), ['end', 'start'])
})

test('N-003 성능: 10명 · 일정 280개 · 300회, 추천 중앙값 100ms 미만', () => {
  const ten = Array.from({ length: 10 }, (_, i) => ({ id: 'm' + i, prefs: { morning: (i % 3) / 2 } }))
  const busy = {}
  ten.forEach((m, i) => { busy[m.id] = Array.from({ length: 28 }, (_, k) => { const d = 14 + (k % 7), h = 9 + ((k * 3 + i) % 12); return { start: t(d, h), end: t(d, h + 1) } }) })
  const ms = []
  for (let r = 0; r < 300; r++) { const s = performance.now(); weekOptions({ members: ten, busy, weekStart: WEEK, durationMin: 120, now: NOW }); ms.push(performance.now() - s) }
  ms.sort((x, y) => x - y)
  const med = ms[150], p95 = ms[284]
  console.log(`# N-003 median ${med.toFixed(2)}ms p95 ${p95.toFixed(2)}ms`)
  assert.ok(med < 100)
})
