/**
 * 12-expansion 批次 B：拳擊手、咖啡師、伐木工、科學家的專屬機制、狀態、區域與投射物
 * （docs/expansion-12-spec.md §2.3.5–§2.3.8、§3、§4），以及通用狀態規則（chill／burn 取最大、麻痺刷新上限）。
 */

import { describe, expect, it } from 'vitest';

import type { CombatEvent } from '../../src/types/combat';
import { CORE_CONSTANTS, FIGHTER_TUNING, canStartMove, getMoveFrameData } from '../../src/core';
import {
  eventsOf,
  fighter,
  hitsBy,
  mutable,
  run,
  setMechanic,
  setPositions,
  startFighting,
  statusOf,
  step,
} from './expansionHelpers';

describe('拳擊手（boxer）：連擊節奏、重砲破防、腎上腺素', () => {
  it('首擊 +6、45 幀內連續命中 +12；滿值時輕攻擊硬直 +4、重砲肝臟擊破防', () => {
    const sim = startFighting('boxer', 'chef');
    setPositions(sim, -0.5, 0.4);
    const first = run(sim, 8, { pressed: ['light'] });
    expect(hitsBy(first, 0, 'boxer:light_1')).toHaveLength(1);
    expect(fighter(sim, 0).mechanic.value).toBe(6);
    run(sim, 10, { pressed: ['light'] });
    expect(fighter(sim, 0).mechanic.value).toBe(18);

    // 滿值（命中後 45 幀內）：輕攻擊硬直 +4
    const full = startFighting('boxer', 'chef');
    setPositions(full, -0.5, 0.4);
    run(full, 8, { pressed: ['light'] });
    setMechanic(full, 0, 100, true);
    let l2Hit = false;
    step(full, { pressed: ['light'] });
    for (let i = 0; i < 20 && !l2Hit; i++) {
      l2Hit = hitsBy(step(full), 0, 'boxer:light_2').length > 0;
    }
    expect(l2Hit).toBe(true);
    expect(fighter(full, 1).action.state).toBe('hit_light');
    expect(fighter(full, 1).action.totalFrames).toBe(
      getMoveFrameData('boxer:light_2').windows[0]!.hitstun + CORE_CONSTANTS.BOXER_RHYTHM_LIGHT_HITSTUN_BONUS,
    );

    const g = startFighting('boxer', 'chef');
    setPositions(g, -0.6, 0.6);
    setMechanic(g, 0, 100, true);
    const gEvs = run(g, 40, { pressed: ['skill_2'] }, { held: ['guard'] });
    expect(eventsOf(gEvs, 'guard_break').some((e) => e.slot === 1)).toBe(true);

    const plain = startFighting('boxer', 'chef');
    setPositions(plain, -0.6, 0.6);
    const pEvs = run(plain, 40, { pressed: ['skill_2'] }, { held: ['guard'] });
    expect(eventsOf(pEvs, 'guard')[0]?.guardDamage).toBe(55);
    expect(eventsOf(pEvs, 'guard_break')).toHaveLength(0);
  });

  it('節奏不足 45 幀未命中則開始衰減；腎上腺素需節奏 ≥ 30 且未持有，360 幀、招式加速', () => {
    const sim = startFighting('boxer', 'chef');
    setPositions(sim, -3, 3);
    setMechanic(sim, 0, 20);
    expect(canStartMove(fighter(sim, 0), 'skill_3')).toBe(false);
    setMechanic(sim, 0, 60);
    const evs = run(sim, 30, { pressed: ['skill_3'] });
    const adr = eventsOf(evs, 'status_applied').find((e) => e.status === 'adrenaline');
    expect(adr?.durationFrames).toBe(CORE_CONSTANTS.BOXER_ADRENALINE_FRAMES);
    expect(statusOf(fighter(sim, 0), 'adrenaline')?.magnitude).toBe(CORE_CONSTANTS.BOXER_ADRENALINE_MAGNITUDE);
    expect(canStartMove(fighter(sim, 0), 'skill_3')).toBe(false);

    // 加速：重拳 startup 縮短
    step(sim, { pressed: ['heavy'] });
    const base = getMoveFrameData('boxer:heavy');
    expect(fighter(sim, 0).action.totalFrames).toBeLessThan(base.totalFrames);

    // 衰減：最後一次命中後 120 幀內保持，之後每秒 −15
    const d = startFighting('boxer', 'chef');
    setPositions(d, -0.5, 0.4);
    run(d, 8, { pressed: ['light'] });
    setMechanic(d, 0, 60);
    run(d, 100);
    expect(fighter(d, 0).mechanic.value).toBe(60);
    run(d, 80);
    expect(fighter(d, 0).mechanic.value).toBeLessThan(60);
  });
});

describe('咖啡師（barista）：蒸氣壓、蒸氣衝擊、蒸氣幕、旋風打發、必殺蒸氣爆沖', () => {
  it('蒸氣衝擊 3 段推擠並在結束處生成 steam_cloud（2.2m／210 幀）；蒸氣壓不足 35 時 2 段、不生成蒸氣幕', () => {
    const cast = (value: number) => {
      const sim = startFighting('barista', 'chef');
      setPositions(sim, -1.5, 0.5);
      setMechanic(sim, 0, value);
      return { sim, evs: run(sim, 50, { pressed: ['skill_1'] }) };
    };
    const strong = cast(60);
    expect(eventsOf(strong.evs, 'projectile_spawn')[0]?.kind).toBe('steam_blast');
    expect(hitsBy(strong.evs, 0, 'barista:skill_1')).toHaveLength(3);
    const cloud = eventsOf(strong.evs, 'zone_spawn').find((e) => e.kind === 'steam_cloud');
    expect(cloud?.radius).toBe(CORE_CONSTANTS.STEAM_CLOUD_RADIUS);
    expect(cloud?.durationFrames).toBe(CORE_CONSTANTS.STEAM_CLOUD_DURATION);
    expect(fighter(strong.sim, 1).position.x).toBeGreaterThan(0.6);

    const weak = cast(20);
    expect(hitsBy(weak.evs, 0, 'barista:skill_1')).toHaveLength(2);
    expect(eventsOf(weak.evs, 'zone_spawn')).toHaveLength(0);
  });

  it('蒸氣幕：持續傷害不發 hit 事件；咖啡師站在自家蒸氣幕內時對手失去鎖定（不轉向）', () => {
    const sim = startFighting('barista', 'chef');
    setPositions(sim, -1.5, 0.5);
    setMechanic(sim, 0, 100);
    const evs = run(sim, 50, { pressed: ['skill_1'] });
    const cloud = eventsOf(evs, 'zone_spawn').find((e) => e.kind === 'steam_cloud')!;
    expect(cloud).toBeDefined();

    // 對手站在蒸氣幕內：每 20 幀 −2，無 hit
    const ms = mutable(sim);
    ms.fighters[1].position.x = cloud.position.x;
    ms.fighters[1].position.z = cloud.position.z;
    ms.fighters[0].position.x = cloud.position.x - 4;
    const hp0 = fighter(sim, 1).hp;
    const dot = run(sim, 60);
    expect(eventsOf(dot, 'hit')).toHaveLength(0);
    expect(hp0 - fighter(sim, 1).hp).toBe(6);

    // 咖啡師躲進蒸氣幕：對手面向不再追蹤
    ms.fighters[1].position.x = cloud.position.x + 3;
    ms.fighters[0].position.x = cloud.position.x;
    ms.fighters[0].position.z = cloud.position.z;
    ms.fighters[1].facingYaw = 0;
    run(sim, 5);
    expect(fighter(sim, 1).facingYaw).toBe(0);
    // 離開後恢復鎖定
    ms.fighters[0].position.x = cloud.position.x - 4;
    ms.fighters[0].position.z = cloud.position.z;
    run(sim, 2);
    expect(fighter(sim, 1).facingYaw).not.toBe(0);
  });

  it('滾燙濃縮潑灑：需 ≥ 15，命中 burn_slow 120 幀、0.3；旋風打發架式吸收後跳 26 反擊', () => {
    const sim = startFighting('barista', 'chef');
    setPositions(sim, -1.0, 0.5);
    setMechanic(sim, 0, 10);
    expect(canStartMove(fighter(sim, 0), 'skill_2')).toBe(false);
    setMechanic(sim, 0, 60);
    const evs = run(sim, 20, { pressed: ['skill_2'] });
    expect(hitsBy(evs, 0, 'barista:skill_2')).toHaveLength(1);
    const burn = statusOf(fighter(sim, 1), 'burn_slow');
    expect(burn?.magnitude).toBe(CORE_CONSTANTS.BARISTA_BURN_SLOW_MAGNITUDE);
    expect(eventsOf(evs, 'status_applied').find((e) => e.status === 'burn_slow')?.durationFrames).toBe(120);

    const c = startFighting('barista', 'chef');
    setPositions(c, -1.0, 0.2);
    const cEvs: CombatEvent[] = [...step(c, { pressed: ['skill_3'] })];
    cEvs.push(...step(c));
    cEvs.push(...step(c, undefined, { pressed: ['light'] }));
    let jumped = false;
    for (let i = 0; i < 40; i++) {
      cEvs.push(...step(c));
      if (fighter(c, 0).action.moveId === 'barista:skill_3' && fighter(c, 0).action.frame >= 26) jumped = true;
    }
    expect(jumped).toBe(true);
    expect(hitsBy(cEvs, 1)).toHaveLength(0);
    const counter = hitsBy(cEvs, 0, 'barista:skill_3');
    expect(counter).toHaveLength(1);
    expect(counter[0]?.counter).toBe(true);
  });

  it('必殺蒸氣爆沖：6 段、最後一段擊飛撞邊 boundary_impact，結束生成 3.2m 蒸氣幕並消耗全部蒸氣壓', () => {
    const sim = startFighting('barista', 'chef');
    setPositions(sim, -1.0, 1.0);
    mutable(sim).fighters[0].meter = 100;
    setMechanic(sim, 0, 100);
    const evs = run(sim, 150, { pressed: ['ultimate'] });
    expect(eventsOf(evs, 'ultimate_start')).toHaveLength(1);
    const hits = hitsBy(evs, 0, 'barista:ultimate');
    expect(hits).toHaveLength(6);
    expect(hits[5]?.reaction).toBe('launch');
    expect(eventsOf(evs, 'boundary_impact').some((e) => e.slot === 1)).toBe(true);
    const cloud = eventsOf(evs, 'zone_spawn').find((e) => e.kind === 'steam_cloud');
    expect(cloud?.radius).toBe(CORE_CONSTANTS.STEAM_CLOUD_ULT_RADIUS);
    expect(cloud?.durationFrames).toBe(CORE_CONSTANTS.STEAM_CLOUD_ULT_DURATION);
    expect(fighter(sim, 0).mechanic.value).toBeLessThan(10);
  });
});

describe('伐木工（lumberjack）：巨木慣性、硬架反揮、劈柴霸體、強化震波', () => {
  it('命中 +12；硬架反揮霸體吸收 ×0.6 傷害、+8 慣性、跳到 44 反擊', () => {
    const sim = startFighting('lumberjack', 'chef');
    setPositions(sim, -1.0, 0.4);
    run(sim, 20, { pressed: ['light'] });
    expect(fighter(sim, 0).mechanic.value).toBe(12);

    run(sim, 30);
    setPositions(sim, -1.0, 0.2);
    setMechanic(sim, 0, 40);
    const hp0 = fighter(sim, 0).hp;
    const evs: CombatEvent[] = [...step(sim, { pressed: ['skill_3'] })];
    evs.push(...step(sim));
    evs.push(...step(sim, undefined, { pressed: ['light'] }));
    let jumped = false;
    for (let i = 0; i < 50; i++) {
      evs.push(...step(sim));
      if (fighter(sim, 0).action.moveId === 'lumberjack:skill_3' && fighter(sim, 0).action.frame >= 44) jumped = true;
    }
    expect(eventsOf(evs, 'super_armor_absorb').some((e) => e.slot === 0)).toBe(true);
    expect(hp0 - fighter(sim, 0).hp).toBe(Math.round(30 * 0.6));
    expect(jumped).toBe(true);
    const counter = hitsBy(evs, 0, 'lumberjack:skill_3');
    expect(counter).toHaveLength(1);
    expect(counter[0]?.counter).toBe(true);
    // 40 − 20（消耗） + 8（吸收） + 12（反擊命中）
    expect(fighter(sim, 0).mechanic.value).toBe(40);
  });

  it('硬架反揮需 ≥ 20；慣性 ≥ 50 時劈柴重斬 8–22 霸體，< 50 時被打斷', () => {
    const sim = startFighting('lumberjack', 'chef');
    setMechanic(sim, 0, 10);
    expect(canStartMove(fighter(sim, 0), 'skill_3')).toBe(false);

    const heavy = (value: number) => {
      const s = startFighting('lumberjack', 'chef');
      setPositions(s, -1.0, 0.4);
      setMechanic(s, 0, value);
      const evs: CombatEvent[] = [...step(s, { pressed: ['heavy'] })];
      for (let i = 0; i < 6; i++) evs.push(...step(s));
      evs.push(...run(s, 40, undefined, { pressed: ['light'] }));
      return evs;
    };
    const armored = heavy(60);
    expect(eventsOf(armored, 'super_armor_absorb').some((e) => e.slot === 0)).toBe(true);
    expect(hitsBy(armored, 0, 'lumberjack:heavy')).toHaveLength(1);

    const plain = heavy(20);
    expect(eventsOf(plain, 'super_armor_absorb')).toHaveLength(0);
    expect(hitsBy(plain, 0, 'lumberjack:heavy')).toHaveLength(0);
  });

  it('巨木震地劈：一般震波 4.0m；滿慣性強化 6.0m 並於出招後歸零；震波跳躍可躲', () => {
    const cast = (value: number, active: boolean, dist: number, jump = false) => {
      const s = startFighting('lumberjack', 'chef');
      setPositions(s, -dist / 2, dist / 2);
      setMechanic(s, 0, value, active);
      const evs: CombatEvent[] = [...step(s, { pressed: ['skill_2'] })];
      for (let i = 0; i < 60; i++) {
        evs.push(...step(s, undefined, jump && fighter(s, 0).action.frame === 24 ? { pressed: ['jump'] } : undefined));
      }
      return { s, evs };
    };
    expect(hitsBy(cast(0, false, 3.5).evs, 0, 'lumberjack:skill_2')).toHaveLength(1);
    expect(hitsBy(cast(0, false, 5.2).evs, 0, 'lumberjack:skill_2')).toHaveLength(0);
    const enh = cast(100, true, 5.2);
    expect(hitsBy(enh.evs, 0, 'lumberjack:skill_2')).toHaveLength(1);
    expect(fighter(enh.s, 0).mechanic.value).toBeLessThan(20);
    expect(hitsBy(cast(0, false, 3.5, true).evs, 0, 'lumberjack:skill_2')).toHaveLength(0);
  });

  it('鏈鋸連斬 6 段，第 6 段破防', () => {
    const s = startFighting('lumberjack', 'chef');
    setPositions(s, -0.9, 0.4);
    const evs = run(s, 110, { pressed: ['skill_1'] }, { held: ['guard'] });
    expect(eventsOf(evs, 'guard')).toHaveLength(6);
    expect(eventsOf(evs, 'guard_break').some((e) => e.slot === 1)).toBe(true);
  });
});

describe('科學家（scientist）：冷凍劑、冷凍瓶、冷凍光束、冷霧帷幕、絕對零度', () => {
  it('冷凍瓶：需 ≥ 30；拋物線落地生成 cryo_field，區內 chill_slow 0.35、持續傷害不發 hit', () => {
    const sim = startFighting('scientist', 'chef');
    setPositions(sim, -3.0, 6.0);
    setMechanic(sim, 0, 20);
    expect(canStartMove(fighter(sim, 0), 'skill_1')).toBe(false);
    setMechanic(sim, 0, 100);
    const evs = run(sim, 50, { pressed: ['skill_1'] });
    expect(eventsOf(evs, 'projectile_spawn')[0]?.kind).toBe('cryo_flask');
    expect(eventsOf(evs, 'projectile_end')[0]?.reason).toBe('expired');
    const field = eventsOf(evs, 'zone_spawn').find((e) => e.kind === 'cryo_field')!;
    expect(field.radius).toBe(CORE_CONSTANTS.CRYO_FIELD_RADIUS);
    // 第 14 幀自前方 0.4m 生成，水平飛行 5.0m 落地
    expect(field.position.x).toBeCloseTo(-3.0 + 0.4 + 5.0, 5);

    const ms = mutable(sim);
    ms.fighters[1].position.x = field.position.x;
    const hp0 = fighter(sim, 1).hp;
    const dot = run(sim, 30);
    expect(eventsOf(dot, 'hit')).toHaveLength(0);
    expect(hp0 - fighter(sim, 1).hp).toBe(4);
    expect(statusOf(fighter(sim, 1), 'chill_slow')?.magnitude).toBe(CORE_CONSTANTS.CRYO_FIELD_CHILL_MAGNITUDE);
  });

  it('冷凍光束：壓制 5 段並附 chill_slow；冷凍劑 < 25 時射程減半', () => {
    const shoot = (value: number, dist: number) => {
      const s = startFighting('scientist', 'chef');
      setPositions(s, -dist / 2, dist / 2);
      setMechanic(s, 0, value);
      return { s, evs: run(s, 90, { pressed: ['skill_2'] }) };
    };
    const strong = shoot(100, 5);
    expect(hitsBy(strong.evs, 0, 'scientist:skill_2')).toHaveLength(5);
    expect(eventsOf(strong.evs, 'status_applied').some((e) => e.slot === 1 && e.status === 'chill_slow')).toBe(true);
    const weak = shoot(10, 5);
    expect(hitsBy(weak.evs, 0)).toHaveLength(0);
  });

  it('冷霧帷幕：需 ≥ 15，側後閃避並使下一次命中算反擊；冷凍劑耗盡後 180 幀不回復', () => {
    const sim = startFighting('scientist', 'chef');
    setPositions(sim, -1.5, 1.5);
    setMechanic(sim, 0, 10);
    expect(canStartMove(fighter(sim, 0), 'skill_3')).toBe(false);
    setMechanic(sim, 0, 40);
    run(sim, 35, { pressed: ['skill_3'] });
    const ms = mutable(sim);
    ms.fighters[1].position.x = fighter(sim, 0).position.x + 0.9;
    ms.fighters[1].position.z = fighter(sim, 0).position.z;
    const evs = run(sim, 15, { pressed: ['light'] });
    const hit = hitsBy(evs, 0, 'scientist:light_1')[0];
    expect(hit?.counter).toBe(true);

    const d = startFighting('scientist', 'chef');
    setPositions(d, -3, 3);
    setMechanic(d, 0, 30);
    const dep = run(d, 5, { pressed: ['skill_1'] });
    expect(eventsOf(dep, 'mechanic').some((e) => e.slot === 0 && e.change === 'depleted')).toBe(true);
    run(d, 170);
    expect(fighter(d, 0).mechanic.value).toBe(0);
    run(d, 90);
    expect(fighter(d, 0).mechanic.value).toBeGreaterThan(0);
  });

  it('絕對零度：生成 4.0m cryo_field、5 段命中（chill_slow 0.4）；冷凍劑 < 50 縮為 2.8m', () => {
    const cast = (value: number, dist: number) => {
      const s = startFighting('scientist', 'chef');
      setPositions(s, -dist / 2, dist / 2);
      mutable(s).fighters[0].meter = 100;
      setMechanic(s, 0, value);
      return { s, evs: run(s, 110, { pressed: ['ultimate'] }) };
    };
    const full = cast(100, 3.4);
    const hits = hitsBy(full.evs, 0, 'scientist:ultimate');
    expect(hits).toHaveLength(5);
    expect(hits[4]?.reaction).toBe('launch');
    const zone = eventsOf(full.evs, 'zone_spawn').find((e) => e.kind === 'cryo_field');
    expect(zone?.radius).toBe(CORE_CONSTANTS.CRYO_FIELD_ULT_RADIUS);
    expect(eventsOf(full.evs, 'status_applied').some((e) => e.status === 'chill_slow' && e.slot === 1)).toBe(true);
    // 必殺 0.4 與低溫場 0.35 取最大
    expect(statusOf(fighter(full.s, 1), 'chill_slow')?.magnitude).toBe(0.4);

    const weak = cast(30, 3.4);
    expect(hitsBy(weak.evs, 0)).toHaveLength(0);
    expect(eventsOf(weak.evs, 'zone_spawn').find((e) => e.kind === 'cryo_field')?.radius).toBe(
      CORE_CONSTANTS.SCIENTIST_ULT_WEAK_RADIUS,
    );
  });
});

describe('通用狀態規則', () => {
  it('chill_slow 與 burn_slow 並存時走速取較大減速（不相乘）；chill 衝刺距離同步縮短', () => {
    const sim = startFighting('chef', 'worker');
    setPositions(sim, -3, 3);
    const f = fighter(sim, 0);
    f.statusEffects.push({ kind: 'burn_slow', remainingFrames: 120, totalFrames: 120, magnitude: 0.3, source: 1 });
    f.statusEffects.push({ kind: 'chill_slow', remainingFrames: 120, totalFrames: 120, magnitude: 0.35, source: 1 });
    step(sim, { move: { x: 0, y: 1 } });
    const v = fighter(sim, 0).velocity;
    expect(Math.hypot(v.x, v.z)).toBeCloseTo(FIGHTER_TUNING.chef.walkSpeed * 0.65, 6);

    const a = startFighting('chef', 'worker');
    setPositions(a, -3, 3, 0, 6);
    const b = startFighting('chef', 'worker');
    setPositions(b, -3, 3, 0, 6);
    fighter(b, 0).statusEffects.push({ kind: 'chill_slow', remainingFrames: 120, totalFrames: 120, magnitude: 0.35, source: 1 });
    run(a, 30, { pressed: ['dash'], move: { x: 0, y: 1 } });
    run(b, 30, { pressed: ['dash'], move: { x: 0, y: 1 } });
    const da = Math.abs(fighter(a, 0).position.z);
    const db = Math.abs(fighter(b, 0).position.z);
    expect(db).toBeCloseTo(da * 0.65, 1);
  });

  it('paralysis 重複施加不疊加：刷新為 max(剩餘, min(新時長, 60))', () => {
    const fire = (remaining: number): { applied: number; after: number } => {
      const sim = startFighting('electrician', 'chef');
      setPositions(sim, -2.5, 2.5);
      setMechanic(sim, 0, 100);
      fighter(sim, 1).statusEffects.push({ kind: 'paralysis', remainingFrames: remaining, totalFrames: remaining, magnitude: 0, source: 0 });
      step(sim, { pressed: ['skill_2'] });
      for (let i = 0; i < 60; i++) {
        const before = statusOf(fighter(sim, 1), 'paralysis')?.remainingFrames ?? 0;
        const evs = step(sim);
        // 既有狀態僅刷新、不重發 status_applied，因此以 arc_bolt 命中當幀判定
        if (hitsBy(evs, 0, 'electrician:skill_2').length > 0) {
          return { applied: before, after: statusOf(fighter(sim, 1), 'paralysis')!.remainingFrames };
        }
      }
      throw new Error('arc_bolt 未命中');
    };
    // 剩餘短：刷新為新時長 30
    expect(fire(5).after).toBe(CORE_CONSTANTS.ARC_BOLT_PARALYSIS_FRAMES);
    // 剩餘長：保留剩餘（不重置為 30、也不相加）
    const long = fire(200);
    expect(long.after).toBeLessThanOrEqual(long.applied);
    expect(long.after).toBeGreaterThan(CORE_CONSTANTS.PARALYSIS_REFRESH_CAP);
  });
});
