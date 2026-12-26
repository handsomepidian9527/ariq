/**
 * Public-repositories-only policy: classifies the visibility flags GitHub already includes
 * in repository objects. Only an explicit, consistent "public" counts; anything else is refused.
 */

export type RepoVisibility = 'public' | 'non_public' | 'unknown';

/**
 * `private` is GitHub's long-standing flag (internal repositories also report `true`);
 * `visibility` is absent from code search results, so it may be missing but never contradict.
 */
export function classifyVisibility(raw: unknown): RepoVisibility {
  if (typeof raw !== 'object' || raw === null) return 'unknown';
  const flags = raw as { private?: unknown; visibility?: unknown };
  if (flags.private === true || flags.visibility === 'private' || flags.visibility === 'internal') return 'non_public';
  if (flags.private !== false) return 'unknown';
  return flags.visibility === undefined || flags.visibility === 'public' ? 'public' : 'unknown';
}
