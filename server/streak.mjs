// Run streak across all of a runner's rooms, worked out from settled results (never stored).
//  - A done run adds 1. A sick day keeps the streak as it is (sick days act as rest shields).
//  - Each full-week bonus earns 1 extra shield. A missed run uses up a shield if there is one, so the
//    streak survives (the deposit for that run is still kept: shields never touch money).
//  - A miss with no shield breaks the streak. Comeback: finish the next 3 runs in a row and the streak
//    you had comes back, plus those 3. A second miss before that ends the comeback.
//  - Badges at 7, 30 and 100 (best streak). Badges and shields are never bought and are worth no money.
export const COMEBACK_RUNS = 3;
export const BADGES = [7, 30, 100];

/**
 * @param {{ day: string, status: 'done'|'missed'|'sick' }[]} results settled results, any order
 * @param {string[]} bonusEnds the last day of each week that earned a full-week bonus
 */
export function computeStreak(results, bonusEnds = []) {
  const events = [...results].sort((a, b) => a.day.localeCompare(b.day));
  const ends = [...bonusEnds].sort();
  let e = 0;
  let shields = 0;
  let shieldsUsed = 0;
  let current = 0;
  let best = 0;
  let saved = null; // streak waiting to come back
  let comebackDone = 0;
  for (const r of events) {
    while (e < ends.length && ends[e] < r.day) {
      shields++;
      e++;
    }
    if (r.status === 'done') {
      current++;
      if (saved !== null && ++comebackDone >= COMEBACK_RUNS) {
        current += saved;
        saved = null;
        comebackDone = 0;
      }
    } else if (r.status === 'missed') {
      if (shields > 0) {
        shields--;
        shieldsUsed++;
      } else {
        saved = saved === null && current > 0 ? current : null;
        current = 0;
        comebackDone = 0;
      }
    }
    best = Math.max(best, current);
  }
  shields += ends.length - e; // bonuses for weeks that ended after the last settled run
  return {
    current,
    best,
    shields,
    shieldsUsed,
    comeback: saved === null ? null : { restores: saved, runsLeft: COMEBACK_RUNS - comebackDone },
    badges: BADGES.filter((b) => best >= b),
    nextBadge: BADGES.find((b) => best < b) ?? null,
  };
}
