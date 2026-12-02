import { describe, expect, it } from 'vitest';
import { TowerDefenseEngine } from '../src/core/tdEngine';
import { STAGES, REAL_STREET_SHOPS, REAL_STREET_STAGES } from '../src/core/tdDefinitions';
import { stageEventFor } from '../src/core/stageEvents';

const shops = REAL_STREET_STAGES.flatMap((s) => REAL_STREET_SHOPS[s.id] ?? []);

describe('Biến cố giữa trận + trùm nhiều pha (anh Kha 02/12)', () => {
  it('mọi tiệm phố thật có 1 biến cố, đủ 4 loại; Phố Dốc không có', () => {
    const kinds = new Set(shops.map((s) => stageEventFor(s)!.kind));
    expect(shops.every((s) => stageEventFor(s))).toBe(true);
    expect(kinds.size).toBe(4);
    expect(stageEventFor(STAGES.stage_2)).toBeNull();
  });
  it('xả hàng: giá đặt món rẻ 30% trong lúc biến cố', () => {
    const st = shops.find((s) => stageEventFor(s)!.kind === 'sale')!;
    const e = new TowerDefenseEngine(st);
    const id = (st.defaultLoadout ?? st.towerIds)![0]!;
    const before = e.getBuildCost(id as never);
    e.eventActive = 'sale';
    expect(e.getBuildCost(id as never)).toBe(Math.round(before * 0.7));
  });
  it('biến cố nổ ra đúng đợt và báo cho màn chơi', () => {
    const st = shops[0]!;
    const ev = stageEventFor(st)!;
    const e = new TowerDefenseEngine(st);
    let seen = false;
    for (let w = 0; w <= ev.wave; w++) {
      e.waveInProgress = false;
      const r = e.startNextWave(false);
      if (r.events.some((x) => x.type === 'stage_event')) seen = true;
    }
    expect(seen).toBe(true);
  });
});
