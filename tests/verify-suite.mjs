// verify-suite.mjs — 추천 엔진(recommend.js)과 DB 보안 규칙(schema.sql)을 검사하는 테스트 7개
// 실행: npm test  (추천 규칙 5개 · 스키마 검사 1개 · 성능 1개)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import { performance } from "node:perf_hooks";
import { crowdPenalty, latePenalty, preferenceOf, scoreSlot, weekOptions } from "../src/lib/recommend.js";

const SCHEMA_PATH = new URL("../supabase/schema.sql", import.meta.url);

test("1. crowdPenalty(C): 앞뒤 일정 간격 4구간 경계값 검증 (60m/30m/10m/<10m)", () => {
  assert.equal(crowdPenalty(60), 0);
  assert.equal(crowdPenalty(45), 0.3);
  assert.equal(crowdPenalty(15), 0.7);
  assert.equal(crowdPenalty(5), 1.0);
});

test("2. latePenalty(L) & preferenceOf(P): 야간 선형 감점 및 시간대 가중 평균 검증", () => {
  assert.equal(latePenalty(17 * 60), 0);
  assert.equal(latePenalty(20 * 60), 0.5);
  assert.equal(latePenalty(22 * 60), 1.0);
  const p = preferenceOf({ morning: 1, afternoon: 0, evening: 0.5 }, 11 * 60, 13 * 60);
  assert.equal(p, 0.5);
});

test("3. 연강 회피 검증: 전원 참석 동일 조건에서 여유 슬롯(90점) > 연강 사이 슬롯(85점)", () => {
  const members = [{ id: "u1" }, { id: "u2" }];
  const d = (h) => new Date(2026, 11, 14, h, 0, 0);
  const busy = {
    u1: [
      { start: d(14).getTime(), end: d(16).getTime() },
      { start: d(17).getTime(), end: d(19).getTime() },
    ],
    u2: [],
  };
  const tight = scoreSlot({ slotStart: d(16), slotEnd: d(17), members, busy });
  const relaxed = scoreSlot({ slotStart: d(11), slotEnd: d(12), members, busy });
  assert.equal(tight.score, 85);
  assert.equal(relaxed.score, 90);
  assert.ok(relaxed.score > tight.score);
});

test("4. 가중치 민감도 검증: C 가중치=0 이면 연강 슬롯과 여유 슬롯이 동점(90=90), C=10 이면 여유 슬롯 우위(90>85)", () => {
  const members = [{ id: "u1" }, { id: "u2" }];
  const d = (h) => new Date(2026, 11, 14, h, 0, 0);
  const busy = {
    u1: [{ start: d(14).getTime(), end: d(16).getTime() }],
    u2: [],
  };
  const postClass = scoreSlot({ slotStart: d(16), slotEnd: d(17), members, busy });
  const morning = scoreSlot({ slotStart: d(10), slotEnd: d(11), members, busy });
  const noWeightDiff = (80 * morning.A + 20 * morning.P) - (80 * postClass.A + 20 * postClass.P);
  assert.equal(noWeightDiff, 0);
  assert.equal(morning.score - postClass.score, 5);
});

test("5. 전원 불가 주간 차선책(Fallback): 3명 전원 가능 시간 0개일 때 2명 가능 슬롯 최우선 반환", () => {
  const members = [{ id: "u1" }, { id: "u2" }, { id: "u3" }];
  const weekStart = new Date(2026, 11, 14, 0, 0, 0);
  const now = new Date(2026, 11, 13, 0, 0, 0);
  const fullDay = (dayOffset) => ({
    start: new Date(2026, 11, 14 + dayOffset, 9, 0).getTime(),
    end: new Date(2026, 11, 14 + dayOffset, 22, 0).getTime(),
  });
  const busy = {
    u1: [0, 1, 2, 3, 4, 5].map(fullDay), // 일요일(6)만 가능
    u2: [0, 1, 2, 3, 4, 5].map(fullDay), // 일요일(6)만 가능
    u3: [0, 1, 2, 3, 4, 5, 6].map(fullDay), // 주 내내 불가
  };
  const opts = weekOptions({ members, busy, weekStart, durationMin: 120, now });
  assert.ok(opts.length >= 1);
  assert.equal(opts[0].available, 2);
  assert.equal(opts[0].total, 3);
});

test("6. PostgreSQL RLS & teammate_busy() 정적 보안 불변식 검증 (바쁨 title 노출 경로 0개)", () => {
  const sql = fs.readFileSync(SCHEMA_PATH, "utf8");
  for (const tbl of ["profiles", "teams", "team_members", "events", "requests", "votes"]) {
    assert.match(sql, new RegExp(`alter table public\\.${tbl} enable row level security;`, "i"));
  }
  const sharedPolicy = sql.match(/create policy "events_shared_select"[\s\S]*?;/i)?.[0] || "";
  assert.ok(sharedPolicy.includes("visibility = 'public'"));
  assert.ok(sharedPolicy.includes("visibility = 'team'"));
  assert.ok(!sharedPolicy.includes("'busy'"), "events_shared_select must NOT allow busy rows");

  const rpc = sql.match(/create or replace function public\.teammate_busy[\s\S]*?\$\$;/i)?.[0] || "";
  assert.match(rpc, /returns table\s*\(\s*user_id uuid,\s*start_at timestamp,\s*end_at timestamp\s*\)/i);
  assert.ok(!/\btitle\b/i.test(rpc), "teammate_busy() must NOT touch or return title column");
});

test("7. 성능 벤치마크 (N=300회 반복): 4인 팀 & 10인 팀(280개 일정) 주간 추천 p50/p95 < 100ms 검증", () => {
  const weekStart = new Date(2026, 11, 14, 0, 0, 0);
  const now = new Date(2026, 11, 13, 0, 0, 0);

  const makeBenchData = (memberCount, eventsPerMember) => {
    const members = Array.from({ length: memberCount }, (_, i) => ({
      id: `m${i}`,
      prefs: { morning: i % 2 ? 1 : 0.5, afternoon: 1, evening: 0 },
    }));
    const busy = {};
    for (let i = 0; i < memberCount; i++) {
      busy[`m${i}`] = [];
      for (let e = 0; e < eventsPerMember; e++) {
        const day = e % 7;
        const sh = 9 + ((i * 3 + e * 2) % 10);
        busy[`m${i}`].push({
          start: new Date(2026, 11, 14 + day, sh, 0).getTime(),
          end: new Date(2026, 11, 14 + day, sh + 2, 0).getTime(),
        });
      }
    }
    return { members, busy };
  };

  const measure = (memberCount, eventsPerMember, runs = 300) => {
    const { members, busy } = makeBenchData(memberCount, eventsPerMember);
    // Warmup
    for (let w = 0; w < 20; w++) weekOptions({ members, busy, weekStart, durationMin: 120, now });
    const samples = [];
    for (let r = 0; r < runs; r++) {
      const t0 = performance.now();
      weekOptions({ members, busy, weekStart, durationMin: 120, now });
      samples.push(performance.now() - t0);
    }
    samples.sort((a, b) => a - b);
    const p50 = samples[Math.floor(runs * 0.5)];
    const p95 = samples[Math.floor(runs * 0.95)];
    const mean = samples.reduce((a, b) => a + b, 0) / runs;
    return { p50: +p50.toFixed(2), p95: +p95.toFixed(2), mean: +mean.toFixed(2) };
  };

  const b4 = measure(4, 14, 300);
  const b10 = measure(10, 28, 300);
  console.log("BENCHMARK_JSON:", JSON.stringify({ cpu: os.cpus()[0]?.model, runs: 300, team4_56events: b4, team10_280events: b10 }));
  assert.ok(b4.p95 < 100);
  assert.ok(b10.p95 < 100);
});
