/**
 * 12-expansion 批次 A：鎮暴警員、汽修技師、高壓電工、城市外送員的專屬機制、狀態、區域與投射物
 * （docs/expansion-12-spec.md §2.3.1–§2.3.4、§3、§4）。
 */

import { describe, expect, it } from 'vitest';

import type { CombatEvent } from '../../src/types/combat';
import { CORE_CONSTANTS, FIGHTER_TUNING, canStartMove } from '../../src/core';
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

describe('鎮暴警員（police）：防線韌性、防線反制、閃光震撼彈', () => {
  it('防線反制：架式中被擊中不受傷 → fortify 300 幀、跳到第 42 幀，盾擊算反擊並扣 30 防線韌性', () => {
    const sim = startFighting('police', 'chef');
    setPositions(sim, -1.0, 0.2);
    const evs: CombatEvent[] = [];
    evs.push(...step(sim, { pressed: ['skill_3'] }));
    expect(fighter(sim, 0).mechanic.value).toBe(20);
    evs.push(...step(sim));
    evs.push(...step(sim, undefined, { pressed: ['light'] }));
    let jumped = false;
    for (let i = 0; i < 40; i++) {
      evs.push(...step(sim));
      if (fighter(sim, 0).action.moveId === 'police:skill_3' && fighter(sim, 0).action.frame >= 42) jumped = true;
    }

    expect(jumped).toBe(true);
    expect(fighter(sim, 0).hp).toBe(FIGHTER_TUNING.police.maxHp);
    expect(hitsBy(evs, 1)).toHaveLength(0);
    const fortify = eventsOf(evs, 'status_applied').find((e) => e.status === 'fortify');
    expect(fortify?.slot).toBe(0);
    expect(fortify?.durationFrames).toBe(CORE_CONSTANTS.POLICE_FORTIFY_FRAMES);
    const counter = hitsBy(evs, 0, 'police:skill_3');
    expect(counter).toHaveLength(1);
    expect(counter[0]?.counter).toBe(true);
    expect(counter[0]?.damage).toBe(Math.round(70 * CORE_CONSTANTS.COUNTER_DAMAGE));
    // 20 + 盾擊命中 +5
    expect(fighter(sim, 0).mechanic.value).toBe(25);
  });

  it('防線韌性 < 30 不可出防線反制；成功防禦 +10；fortify 受到傷害與削防 ×0.7', () => {
    const sim = startFighting('police', 'chef');
    setPositions(sim, -1.0, 0.2);
    setMechanic(sim, 0, 20);
    expect(canStartMove(fighter(sim, 0), 'skill_3')).toBe(false);
    const evs = run(sim, 3, { pressed: ['skill_3'] });
    expect(eventsOf(evs, 'move_start')).toHaveLength(0);

    // 防禦主廚重擊：+10 韌性，削防 40
    setMechanic(sim, 0, 50);
    const guardEvs = run(sim, 40, { held: ['guard'] }, { pressed: ['heavy'] });
    const g = eventsOf(guardEvs, 'guard')[0];
    expect(g?.guardDamage).toBe(40);
    expect(fighter(sim, 0).mechanic.value).toBe(60);

    // fortify：主廚輕攻擊 30 → 21
    const sim2 = startFighting('police', 'chef');
    setPositions(sim2, -1.0, 0.2);
    fighter(sim2, 0).statusEffects.push({ kind: 'fortify', remainingFrames: 300, totalFrames: 300, magnitude: 0.3, source: 0 });
    const hitEvs = run(sim2, 20, undefined, { pressed: ['light'] });
    expect(hitsBy(hitEvs, 1)[0]?.damage).toBe(21);
    const guardFort = run(sim2, 60, { held: ['guard'] }, { pressed: ['heavy'] });
    expect(eventsOf(guardFort, 'guard')[0]?.guardDamage).toBe(28);
  });

  it('防線韌性滿值：盾牆衝撞直接破防，且自身受到的削防 ×0.5', () => {
    const sim = startFighting('police', 'chef');
    setPositions(sim, -2.0, 0.5);
    setMechanic(sim, 0, 100, true);
    const evs = run(sim, 40, { pressed: ['skill_1'] }, { held: ['guard'] });
    expect(eventsOf(evs, 'status_applied').some((e) => e.slot === 0 && e.status === 'super_armor')).toBe(true);
    expect(eventsOf(evs, 'guard').some((e) => e.attacker === 0)).toBe(true);
    expect(eventsOf(evs, 'guard_break').some((e) => e.slot === 1)).toBe(true);

    const sim2 = startFighting('police', 'chef');
    setPositions(sim2, -1.0, 0.2);
    setMechanic(sim2, 0, 100, true);
    const g = run(sim2, 40, { held: ['guard'] }, { pressed: ['heavy'] });
    expect(eventsOf(g, 'guard')[0]?.guardDamage).toBe(20);
  });

  it('閃光震撼彈：拋物線命中 → hit（projectile）+ paralysis 40 幀；落地爆閃波及；未波及 expired；撞邊 boundary', () => {
    const fire = (x1: number): { evs: CombatEvent[]; sim: ReturnType<typeof startFighting> } => {
      const sim = startFighting('police', 'chef');
      setPositions(sim, -3.0, x1);
      return { evs: run(sim, 60, { pressed: ['skill_2'] }), sim };
    };

    // 直擊
    const direct = fire(3.4);
    expect(eventsOf(direct.evs, 'projectile_spawn')[0]?.kind).toBe('flashbang');
    const hit = hitsBy(direct.evs, 0, 'police:skill_2')[0];
    expect(hit?.source).toBe('projectile');
    expect(hit?.damage).toBe(30);
    const par = eventsOf(direct.evs, 'status_applied').find((e) => e.slot === 1 && e.status === 'paralysis');
    expect(par?.durationFrames).toBe(CORE_CONSTANTS.FLASHBANG_PARALYSIS_FRAMES);
    expect(eventsOf(direct.evs, 'projectile_end')[0]?.reason).toBe('hit');

    // 落地／到期爆閃波及（爆閃半徑 1.2m）
    const blast = fire(4.6);
    expect(hitsBy(blast.evs, 0, 'police:skill_2')).toHaveLength(1);

    // 遠離爆心：未命中，expired
    const miss = fire(6.5);
    expect(hitsBy(miss.evs, 0)).toHaveLength(0);
    expect(eventsOf(miss.evs, 'projectile_end')[0]?.reason).toBe('expired');

    // 被防：削血 10%、無麻痺
    const simG = startFighting('police', 'chef');
    setPositions(simG, -3.0, 3.4);
    const gEvs = run(simG, 60, { pressed: ['skill_2'] }, { held: ['guard'] });
    const ge = eventsOf(gEvs, 'guard')[0];
    expect(ge?.chipDamage).toBe(3);
    expect(statusOf(fighter(simG, 1), 'paralysis')).toBeUndefined();
    expect(eventsOf(gEvs, 'projectile_end')[0]?.reason).toBe('guarded');

    // 撞邊界：生成後把對手移到背後，閃光彈飛出 12m 邊界 → boundary
    const simB = startFighting('police', 'chef');
    setPositions(simB, 8.0, 10.0);
    const bEvs: CombatEvent[] = [];
    bEvs.push(...step(simB, { pressed: ['skill_2'] }));
    for (let i = 0; i < 40; i++) {
      const ev = step(simB);
      bEvs.push(...ev);
      if (ev.some((e) => e.type === 'projectile_spawn')) {
        mutable(simB).fighters[1].position.x = -6;
      }
    }
    const end = eventsOf(bEvs, 'projectile_end')[0];
    expect(end?.reason).toBe('boundary');
    expect(Math.hypot(end!.position.x, end!.position.z)).toBeLessThanOrEqual(12 + 1e-9);
    expect(hitsBy(bEvs, 0)).toHaveLength(0);
  });
});

describe('汽修技師（mechanic）：扭力增壓、超載、潤滑機油漬', () => {
  it('潤滑機油漬：前方 2.5m 生成 oil_slick，區內對手 chill_slow 0.35 走速下降；每人同類最多 1 個', () => {
    const sim = startFighting('mechanic', 'chef');
    setPositions(sim, -2.0, 0.5);
    const evs = run(sim, 20, { pressed: ['skill_2'] });
    const spawn = eventsOf(evs, 'zone_spawn')[0];
    expect(spawn?.kind).toBe('oil_slick');
    expect(spawn?.position.x).toBeCloseTo(0.5, 5);
    expect(spawn?.radius).toBe(CORE_CONSTANTS.OIL_SLICK_RADIUS);
    expect(spawn?.durationFrames).toBe(CORE_CONSTANTS.OIL_SLICK_DURATION);
    expect(statusOf(fighter(sim, 1), 'chill_slow')?.magnitude).toBe(0.35);
    expect(hitsBy(evs, 0)).toHaveLength(0);

    // 區內走路：速度 = 5.0 × (1 − 0.35)
    step(sim, undefined, { move: { x: 0, y: 1 } });
    const v = fighter(sim, 1).velocity;
    expect(Math.hypot(v.x, v.z)).toBeCloseTo(FIGHTER_TUNING.chef.walkSpeed * 0.65, 6);

    // 再放一次：舊區 zone_end、新區 zone_spawn，仍只有 1 個
    run(sim, 30);
    const evs2 = run(sim, 20, { pressed: ['skill_2'] });
    expect(eventsOf(evs2, 'zone_end').some((e) => e.zoneId === spawn?.zoneId)).toBe(true);
    expect(fighter(sim, 0).zones.filter((z) => z.kind === 'oil_slick')).toHaveLength(1);
  });

  it('扭力：命中 +10、被防 +4；滿 100 進入 300 幀超載（削防 ×1.5、渦輪突刺第 4 段破防），結束歸零', () => {
    const sim = startFighting('mechanic', 'chef');
    setPositions(sim, -1.0, 0.2);
    run(sim, 25, { pressed: ['light'] });
    expect(fighter(sim, 0).mechanic.value).toBe(10);
    run(sim, 25, { pressed: ['light'] }, { held: ['guard'] });
    expect(fighter(sim, 0).mechanic.value).toBe(14);

    setMechanic(sim, 0, 95);
    const evs = run(sim, 25, { pressed: ['light'] });
    const changes = eventsOf(evs, 'mechanic').filter((e) => e.slot === 0).map((e) => e.change);
    expect(changes).toEqual(['full', 'activated']);
    expect(fighter(sim, 0).mechanic.active).toBe(true);
    expect(fighter(sim, 0).mechanic.cooldownFrames).toBeGreaterThan(250);

    // 超載中削防 ×1.5：light_1 gd 7 → 11
    const g = run(sim, 30, { pressed: ['light'] }, { held: ['guard'] });
    expect(eventsOf(g, 'guard')[0]?.guardDamage).toBe(11);

    // 超載中渦輪突刺第 4 段 guardBreak
    setPositions(sim, -2.5, 0.5);
    const t = run(sim, 60, { pressed: ['skill_1'] }, { held: ['guard'] });
    expect(eventsOf(t, 'guard').length).toBeGreaterThanOrEqual(4);
    expect(eventsOf(t, 'guard_break').some((e) => e.slot === 1)).toBe(true);

    // 超載結束 → deactivated + depleted，值歸零
    const end = run(sim, 320);
    expect(eventsOf(end, 'mechanic').filter((e) => e.slot === 0).map((e) => e.change)).toEqual(['deactivated', 'depleted']);
    expect(fighter(sim, 0).mechanic.value).toBe(0);
    expect(fighter(sim, 0).mechanic.active).toBe(false);
  });

  it('未超載時渦輪突刺 4 段被防不破防；千斤頂上頂起手無敵並擊飛', () => {
    const sim = startFighting('mechanic', 'chef');
    setPositions(sim, -2.5, 0.5);
    const t = run(sim, 60, { pressed: ['skill_1'] }, { held: ['guard'] });
    expect(eventsOf(t, 'guard')).toHaveLength(4);
    expect(eventsOf(t, 'guard_break')).toHaveLength(0);

    const sim2 = startFighting('mechanic', 'chef');
    setPositions(sim2, -1.0, 0.2);
    step(sim2, { pressed: ['skill_3'] });
    expect(fighter(sim2, 0).invulnerableFrames).toBeGreaterThan(0);
    const evs = run(sim2, 20);
    expect(hitsBy(evs, 0, 'mechanic:skill_3')[0]?.reaction).toBe('launch');
  });
});

describe('高壓電工（electrician）：電容蓄電、電弧線圈、高壓拉弧、絕緣閃步、萬伏雷網', () => {
  it('電弧線圈：需電容 ≥ 30；前方 3m 生成 arc_coil，生成後第 20 幀脈衝 12 傷害 + paralysis 20（不發 hit），防禦中無效', () => {
    const sim = startFighting('electrician', 'chef');
    setPositions(sim, -3.0, 0.0);
    setMechanic(sim, 0, 20);
    expect(canStartMove(fighter(sim, 0), 'skill_1')).toBe(false);
    setMechanic(sim, 0, 50);
    const evs = run(sim, 15, { pressed: ['skill_1'] });
    const spawn = eventsOf(evs, 'zone_spawn')[0];
    expect(spawn?.kind).toBe('arc_coil');
    expect(spawn?.position.x).toBeCloseTo(0.0, 5);
    expect(fighter(sim, 0).mechanic.value).toBeLessThan(25);

    const hpBefore = fighter(sim, 1).hp;
    const pulse = run(sim, 20);
    expect(fighter(sim, 1).hp).toBe(hpBefore - CORE_CONSTANTS.ARC_COIL_PULSE_DAMAGE);
    expect(eventsOf(pulse, 'hit')).toHaveLength(0);
    const par = eventsOf(pulse, 'status_applied').find((e) => e.status === 'paralysis');
    expect(par?.durationFrames).toBe(CORE_CONSTANTS.ARC_COIL_PARALYSIS_FRAMES);
    expect(fighter(sim, 1).action.state).toBe('hit_heavy');

    // 防禦中：下一次脈衝無效
    run(sim, 30, undefined, { held: ['guard'] });
    const hpGuard = fighter(sim, 1).hp;
    run(sim, 50, undefined, { held: ['guard'] });
    expect(fighter(sim, 1).hp).toBe(hpGuard);
  });

  it('高壓拉弧：電容 ≥ 25 命中 paralysis 30；不足 25 射程減半、無麻痺；撞邊界 boundary', () => {
    const shoot = (value: number, dist: number) => {
      const sim = startFighting('electrician', 'chef');
      setPositions(sim, -dist / 2, dist / 2);
      setMechanic(sim, 0, value);
      return { sim, evs: run(sim, 60, { pressed: ['skill_2'] }) };
    };
    const strong = shoot(50, 7);
    const hit = hitsBy(strong.evs, 0, 'electrician:skill_2')[0];
    expect(hit?.reaction).toBe('hit_heavy');
    expect(eventsOf(strong.evs, 'status_applied').find((e) => e.status === 'paralysis')?.durationFrames).toBe(30);

    const weak = shoot(10, 7);
    expect(hitsBy(weak.evs, 0)).toHaveLength(0);
    expect(eventsOf(weak.evs, 'projectile_end')[0]?.reason).toBe('expired');
    const weakClose = shoot(10, 4);
    expect(hitsBy(weakClose.evs, 0)).toHaveLength(1);
    expect(eventsOf(weakClose.evs, 'status_applied').some((e) => e.status === 'paralysis')).toBe(false);

    const sim = startFighting('electrician', 'chef');
    setPositions(sim, 4.0, 6.0);
    const bEvs: CombatEvent[] = [...step(sim, { pressed: ['skill_2'] })];
    for (let i = 0; i < 50; i++) {
      const ev = step(sim);
      bEvs.push(...ev);
      if (ev.some((e) => e.type === 'projectile_spawn')) mutable(sim).fighters[1].position.x = -6;
    }
    expect(eventsOf(bEvs, 'projectile_end')[0]?.reason).toBe('boundary');
  });

  it('絕緣閃步：第 4 幀電容 +10、無敵 2–14、側後位移約 3m', () => {
    const sim = startFighting('electrician', 'chef');
    setPositions(sim, -1.0, 1.0);
    setMechanic(sim, 0, 50);
    const x0 = fighter(sim, 0).position.x;
    run(sim, 5, { pressed: ['skill_3'] });
    expect(fighter(sim, 0).mechanic.value).toBeGreaterThanOrEqual(60);
    expect(fighter(sim, 0).invulnerableFrames).toBeGreaterThan(0);
    run(sim, 20);
    const p = fighter(sim, 0).position;
    expect(Math.hypot(p.x - x0, p.z)).toBeGreaterThan(2.7);
    expect(p.x).toBeLessThan(x0);
  });

  it('萬伏雷網：電容 ≥ 50 半徑 4.5m 五段命中並消耗全部；< 50 半徑 3.0m', () => {
    const cast = (value: number) => {
      const sim = startFighting('electrician', 'chef');
      setPositions(sim, -2.0, 2.0);
      setMechanic(sim, 0, value);
      mutable(sim).fighters[0].meter = 100;
      return { sim, evs: run(sim, 100, { pressed: ['ultimate'] }) };
    };
    const full = cast(100);
    const hits = hitsBy(full.evs, 0, 'electrician:ultimate');
    expect(hits).toHaveLength(5);
    expect(hits[4]?.reaction).toBe('launch');
    expect(eventsOf(full.evs, 'mechanic').some((e) => e.slot === 0 && e.change === 'depleted')).toBe(true);

    const weak = cast(30);
    expect(hitsBy(weak.evs, 0)).toHaveLength(0);
  });
});

describe('城市外送員（courier）：準點動能、極速甩尾、保溫箱重砸、急煞滑踢', () => {
  it('高速移動每秒 +10；受擊 −20；滿值走速 ×1.15', () => {
    const sim = startFighting('courier', 'chef');
    setPositions(sim, -2.0, 3.0, 6.0, 0);
    run(sim, 120, { move: { x: 0, y: 1 } });
    expect(fighter(sim, 0).mechanic.value).toBeGreaterThan(18);
    expect(fighter(sim, 0).mechanic.value).toBeLessThanOrEqual(20.5);

    setPositions(sim, -1.0, 0.2);
    setMechanic(sim, 0, 50);
    run(sim, 20, undefined, { pressed: ['light'] });
    expect(fighter(sim, 0).mechanic.value).toBeLessThanOrEqual(30 + 1e-9);

    const fast = startFighting('courier', 'chef');
    setPositions(fast, -2.0, 4.0);
    setMechanic(fast, 0, 100, true);
    step(fast, { move: { x: 0, y: 1 } });
    const v = fighter(fast, 0).velocity;
    expect(Math.hypot(v.x, v.z)).toBeCloseTo(FIGHTER_TUNING.courier.walkSpeed * 1.15, 6);
  });

  it('極速甩尾：未強化 2 段；準點動能強化中第 3 段（launch）生效且施放後歸零', () => {
    const cast = (enhanced: boolean) => {
      const sim = startFighting('courier', 'chef');
      setPositions(sim, -2.5, 1.0);
      if (enhanced) setMechanic(sim, 0, 100, true);
      return { sim, evs: run(sim, 60, { pressed: ['skill_1'] }) };
    };
    const plain = cast(false);
    expect(hitsBy(plain.evs, 0, 'courier:skill_1')).toHaveLength(2);

    const boosted = cast(true);
    const hits = hitsBy(boosted.evs, 0, 'courier:skill_1');
    expect(hits).toHaveLength(3);
    expect(hits[2]?.reaction).toBe('launch');
    const changes = eventsOf(boosted.evs, 'mechanic').filter((e) => e.slot === 0).map((e) => e.change);
    expect(changes.slice(0, 2)).toEqual(['deactivated', 'depleted']);
  });

  it('保溫箱重砸被防直接破防；急煞滑踢為下段（跳躍可躲）', () => {
    const sim = startFighting('courier', 'chef');
    setPositions(sim, -1.0, 0.8);
    const evs = run(sim, 40, { pressed: ['skill_2'] }, { held: ['guard'] });
    expect(eventsOf(evs, 'guard_break').some((e) => e.slot === 1)).toBe(true);

    const slide = (jump: boolean) => {
      const s = startFighting('courier', 'chef');
      setPositions(s, -2.0, 1.5);
      return run(s, 30, { pressed: ['skill_3'] }, jump ? { pressed: ['jump'] } : undefined);
    };
    expect(hitsBy(slide(false), 0, 'courier:skill_3')).toHaveLength(1);
    expect(hitsBy(slide(true), 0, 'courier:skill_3')).toHaveLength(0);
  });
});
