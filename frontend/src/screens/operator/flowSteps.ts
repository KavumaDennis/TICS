/**
 * flowSteps.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Shared step indicator definition for the traveler workflow:
 *   Describe your trip → Match operators → Send request → Track response.
 * Used by every screen in the flow via the existing ProgressTracker component.
 * ─────────────────────────────────────────────────────────────────────────────
 */

type StepState = 'done' | 'active' | 'todo';

export type FlowStepState = Record<'describe' | 'match' | 'request' | 'track', StepState>;

export function buildFlowSteps(state: FlowStepState) {
  return [
    { label: 'Describe', icon: 'search' as const, state: state.describe },
    { label: 'Match', icon: 'business' as const, state: state.match },
    { label: 'Request', icon: 'send' as const, state: state.request },
    { label: 'Track', icon: 'time' as const, state: state.track },
  ];
}

/** Convenience presets for each screen in the flow. */
export const FLOW_STEP_STATES = {
  describe: { describe: 'active', match: 'todo', request: 'todo', track: 'todo' },
  match: { describe: 'done', match: 'active', request: 'todo', track: 'todo' },
  request: { describe: 'done', match: 'done', request: 'active', track: 'todo' },
  track: { describe: 'done', match: 'done', request: 'done', track: 'active' },
} as const satisfies Record<string, FlowStepState>;
