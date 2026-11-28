// Galaxy stories: the same live events told as different tales. Each story is a class with
//   static id, title, blurb
//   attach() / detach()          add and remove its own scene objects and planet marks
//   onEvent(ev, meta, { scout, actor, rec })   its set pieces for one event
//   update(dt, t)                per-frame marks drawn from the model (so a switch or reload rebuilds them)
//   narrate(ev, meta, ctx)       captain's-log line: [text, tone, low] or null
// The galaxy theme owns movement (ships, warp, camera); a story only decorates.
import { ExplorerStory } from './explorer.js';
import { BugHuntStory } from './bughunt.js';
import { ArmadaStory } from './armada.js';
import { TerraformStory } from './terraform.js';
import { WeaverStory } from './weaver.js';

export const STORIES = [ExplorerStory, BugHuntStory, ArmadaStory, TerraformStory, WeaverStory];

/** Stories announced in the switcher but not built yet (shown disabled). */
export const UPCOMING = [
];

export const DEFAULT_STORY = 'explorer';

export function storyById(id) {
  return STORIES.find((S) => S.id === id) || STORIES.find((S) => S.id === DEFAULT_STORY);
}
