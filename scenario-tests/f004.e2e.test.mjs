// F-004 초대 코드 참여: 데모 모드 앱을 브라우저로 실제 조작하는 E2E 시나리오 테스트
// 실행 전: 다른 터미널에서 `npm run dev -- --port 5179`로 앱을 켠다.
// 브라우저가 없으면 한 번만 `npx playwright-core install chromium-headless-shell`을 실행한다.
import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const BASE = process.env.APP_URL ?? 'http://localhost:5179'

test('F-004 새 사용자가 가입 후 초대 코드 SWE6-2026으로 소공 6조에 참여한다 (틀린 코드는 거절)', async () => {
  const b = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  try {
  const p = await b.newPage()
  p.setDefaultTimeout(15000)
  await p.goto(BASE + '/login')
  await p.getByRole('button', { name: '회원가입' }).click()
  await p.getByPlaceholder('이름').fill('신입팀원')
  await p.getByPlaceholder('name@ulsan.ac.kr').fill('new@ulsan.ac.kr')
  await p.getByPlaceholder('비밀번호').fill('x')
  await p.getByRole('button', { name: '가입하기' }).click()
  await p.getByLabel('팀 만들기 또는 참여').click()
  await p.getByPlaceholder('SWE6-2026').fill('NOPE-0000')
  await p.getByRole('button', { name: '참여', exact: true }).click()
  await p.getByText('초대 코드를 찾을 수 없어요.').waitFor()
  await p.getByPlaceholder('SWE6-2026').fill('swe6-2026')
  await p.getByRole('button', { name: '참여', exact: true }).click()
  await p.waitForURL(/\/teams\/t1/)
  await p.getByText('소공 6조').first().waitFor()
  assert.match(p.url(), /\/teams\/t1/)
  } finally { await b.close() }
})
