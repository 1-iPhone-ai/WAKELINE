/** The working title lives here and only here. */
export const GAME_TITLE = 'WAKELINE';

/** Fixed simulation rate. All gameplay runs in steps of DT seconds. */
export const SIM_HZ = 60;
export const DT = 1 / SIM_HZ;

/** Upper bound on simulation steps run for one rendered frame (bounded catch-up). */
export const MAX_CATCHUP_STEPS = 6;

export const STORAGE_PREFIX = `${GAME_TITLE.toLowerCase()}:`;
