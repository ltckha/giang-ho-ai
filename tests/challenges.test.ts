import { describe, expect, it } from 'vitest';
import { challengeFor, newTrack } from '../src/core/challenges';
import { STAGES } from '../src/core/tdDefinitions';
import { grantChallengeReward, loadTdSave } from '../src/core/saveSystem';

const mem = () => { const m: Record<string, string> = {}; return { getItem: (k: string) => m[k] ?? null, setItem: (k: string, v: string) => { m[k] = v; } }; };

describe('🎯 Thử thách phụ (anh Kha 02/12)', () => {
  it('mỗi màn (trừ màn tập) có 1 thử thách cố định, đủ các loại', () => {
    const ids = Object.keys(STAGES).filter((id) => id !== 'stage_1');
    const kinds = new Set(ids.map((id) => challengeFor(STAGES[id as keyof typeof STAGES]!)!.kind));
    expect(challengeFor(STAGES.stage_1)).toBeNull();
    expect(kinds.size).toBeGreaterThanOrEqual(4);
    expect(challengeFor(STAGES.stage_2)!.text).toBe(challengeFor(STAGES.stage_2)!.text);
  });
  it('chấm đúng: thua thì không đạt; đạt thì thưởng 1 món đúng 1 lần', () => {
    const ch = challengeFor(STAGES.stage_2)!;
    const t = newTrack();
    expect(ch.done(t, { won: false, lives: 20, maxLives: 20 })).toBe(false);
    const s = mem();
    expect(grantChallengeReward('stage_2', 2, s)).toHaveLength(1);
    expect(grantChallengeReward('stage_2', 2, s)).toHaveLength(0);
    expect(loadTdSave(s).challengeDone).toContain('stage_2');
  });
});
