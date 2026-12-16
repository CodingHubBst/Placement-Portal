import type { Round, SPR, SPRCycle, SPRDutyAssignment } from '../types';

type Slot = Pick<Round, 'id' | 'date' | 'startTime' | 'endTime'>;

/** Today's date in local time, as YYYY-MM-DD. */
export const today = () => new Date().toLocaleDateString('en-CA');

/** True if the SPR is already on duty for another round at the same time. */
export const isBusy = (sprId: string, slot: Slot, rounds: Round[]) =>
  rounds.some(
    (r) =>
      r.id !== slot.id && r.assignedSprIds.includes(sprId) &&
      r.date === slot.date && r.startTime < slot.endTime && slot.startTime < r.endTime
  );

function shuffle<T>(items: T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/**
 * Picks SPRs at random. Nobody gets a second duty in a cycle: a new cycle starts only
 * once every SPR has had one. If the only SPRs left are busy at that time, fewer are
 * picked than asked for, rather than breaking that rule.
 */
export function pickSprs(slot: Slot, count: number, sprs: SPR[], cycle: SPRCycle, rounds: Round[], onDuty: string[] = []) {
  const picked: { id: string; cycleId: number }[] = [];
  const used = new Set(sprs.filter((s) => s.usedInCurrentCycle).map((s) => s.id));
  let cycleId = cycle.id;

  while (picked.length < count) {
    const taken = new Set([...onDuty, ...picked.map((p) => p.id)]);
    const free = (s: SPR) => !taken.has(s.id) && !isBusy(s.id, slot, rounds);
    const [next] = shuffle(sprs.filter((s) => !used.has(s.id) && free(s)));
    if (next) {
      used.add(next.id);
      picked.push({ id: next.id, cycleId });
    } else if (sprs.every((s) => used.has(s.id)) && sprs.some(free)) {
      used.clear();
      cycleId += 1;
    } else {
      break;
    }
  }

  const pickedIds = new Set(picked.map((p) => p.id));
  const nextSprs = sprs.map((s) => ({
    ...s,
    totalDuties: s.totalDuties + (pickedIds.has(s.id) ? 1 : 0),
    usedInCurrentCycle: used.has(s.id),
  }));
  return { picked, sprs: nextSprs, cycle: countCycle({ ...cycle, id: cycleId }, nextSprs) };
}

export const countCycle = (cycle: SPRCycle, sprs: SPR[]): SPRCycle => ({
  ...cycle,
  totalSprsInPool: sprs.length,
  usedSprCount: sprs.filter((s) => s.usedInCurrentCycle).length,
});

/** Takes cancelled duties off the count, and puts those SPRs back in the draw for this cycle. */
export function releaseDuties(sprs: SPR[], removed: SPRDutyAssignment[], remaining: SPRDutyAssignment[], cycle: SPRCycle): SPR[] {
  return sprs.map((s) => {
    const mine = removed.filter((d) => d.sprId === s.id);
    if (mine.length === 0) return s;
    const inThisCycle = (d: SPRDutyAssignment) => d.sprId === s.id && d.cycleId === cycle.id;
    const backInDraw = mine.some(inThisCycle) && !remaining.some(inThisCycle);
    return {
      ...s,
      totalDuties: Math.max(0, s.totalDuties - mine.length),
      usedInCurrentCycle: backInDraw ? false : s.usedInCurrentCycle,
    };
  });
}
