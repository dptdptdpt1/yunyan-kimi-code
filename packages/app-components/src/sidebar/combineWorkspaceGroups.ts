import type { WorkspaceGroup, WorkspaceView } from '@moonshot-ai/app-core/client/types';

interface CombinedGroup {
  group: WorkspaceGroup;
  sources: WorkspaceGroup[];
}

export function combineWorkspaceGroups(
  groups: WorkspaceGroup[],
  keyOf: (workspace: WorkspaceView) => string | undefined,
  pinned: ReadonlySet<string>,
): Map<string, CombinedGroup> {
  const buckets = new Map<string, WorkspaceGroup[]>();
  for (const group of groups) {
    const key = keyOf(group.workspace);
    if (key === undefined) continue;
    const bucket = buckets.get(key);
    if (bucket) bucket.push(group);
    else buckets.set(key, [group]);
  }

  const byId = new Map<string, CombinedGroup>();
  for (const sources of buckets.values()) {
    if (sources.length < 2) continue;
    const primary = sources.find(g => pinned.has(g.workspace.id)) ?? sources[0]!;
    const group: WorkspaceGroup = {
      ...primary,
      sessions: sources.flatMap(g => g.sessions).toSorted((a, b) => Date.parse(b.updatedAt!) - Date.parse(a.updatedAt!)),
      hasMore: sources.some(g => g.hasMore),
      loadingMore: sources.some(g => g.loadingMore),
      pinnedCount: sources.reduce((n, g) => n + g.pinnedCount, 0),
    };
    const combined = { group, sources };
    for (const source of sources) byId.set(source.workspace.id, combined);
  }
  return byId;
}
