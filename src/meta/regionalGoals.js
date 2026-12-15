// Permanent regional contracts share the daily contract payout, but never rotate or reset.
export const REGIONAL_GOALS = Object.freeze({
  paper: { mode: 'sprint', text: 'Storybook Sprint · Clip the outside at Mill and exit cleanly', rule: 'mill' },
  fujimi: { mode: 'drift', text: 'Clipping Zone Attack · Link a pair of held slides', rule: 'link' },
  tokyo: { mode: 'underground', text: 'Underground Echo · Beat Bronze without a reset', rule: 'bronze' },
  mussoorie: { mode: 'peak', text: 'Nag Tibba · Climb without a hard hit or reset', rule: 'noImpact' },
  sakura: { mode: 'drift', text: 'Petal Drift · Bank three slides in one session', rule: 'banks' },
  alpine: { mode: 'descent', text: 'Touge Descent · Reach Silver without a reset', rule: 'silver' },
  hollow: { mode: 'quarter', text: 'Forgotten Quarter · Finish without a hard hit or reset', rule: 'noImpact' },
  lunar: { mode: 'tycho', text: 'Tycho Switchbacks · Stay on course without a reset', rule: 'onCourse' },
  clay: { mode: 'circuit', text: 'Potter’s Circuit · Two laps within 10 s, no resets', rule: 'pace' },
  pixel: { mode: 'sprint', text: 'Quest Sprint · Bank a slide and finish without a reset', rule: 'bankFinish' },
  jungle: { mode: 'sprint', text: 'Monsoon Run · Finish the wet loop without a reset', rule: 'clean' },
  apex: { mode: 'bowl', text: 'Stadium Loop · Bronze or better without track limits or resets', rule: 'bronze' },
});

export function goalAtFinish(goal, run, result, targets) {
  if (!goal || !targets || goal.mode !== result.modeId || result.timeExtended || result.respawns || run.respawns) return false;
  switch (goal.rule) {
    case 'bronze': return result.time <= targets.bronze && !run.limits;
    case 'silver': return result.time <= targets.silver;
    case 'noImpact': return !run.hardHit;
    case 'onCourse': return !run.outside;
    case 'pace': return result.laps?.length === 2 && Math.abs(result.laps[0] - result.laps[1]) <= 10;
    case 'bankFinish': return run.banks >= 1;
    case 'clean': return true;
    default: return false;
  }
}
