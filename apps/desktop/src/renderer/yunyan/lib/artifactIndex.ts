import { artifactPresentation } from '@moonshot-ai/app-core/client';
import type { ChatTurn, TurnFileChange } from '@moonshot-ai/app-core/client/types';
import { basename, pathDirname, pathRelativeTo, resolveLocalPath } from '@moonshot-ai/app-core/lib';
import { isOfficeDocumentPath } from '@moonshot-ai/app-core/preview';
import { normalizePathKey } from '@moonshot-ai/app-components/support';

export type ArtifactCategory = 'html' | 'pdf' | 'office' | 'table' | 'doc' | 'image' | 'other';

export interface ArtifactItem {
  path: string;
  name: string;
  directory: string;
  ext: string;
  category: ArtifactCategory;
  turnId: string;
  turnIndex: number;
  added: number;
  removed: number;
  binary: boolean;
  isOffice: boolean;
  canPinDashboard: boolean;
}

export type ArtifactChangesByTurnId = ReadonlyMap<string, readonly TurnFileChange[]> | Readonly<Record<string, readonly TurnFileChange[]>>;

function artifactFromChange(change: TurnFileChange, turnId: string, turnIndex: number, cwd?: string): ArtifactItem {
  const path = cwd ? resolveLocalPath(cwd, change.path) : change.path;
  const normalized = normalizePathKey(path);
  const relative = cwd ? pathRelativeTo(normalized, normalizePathKey(cwd)) : null;
  const displayPath = relative ?? normalized;
  const category = classifyArtifactCategory(path);
  return {
    path,
    name: basename(path),
    directory: pathDirname(displayPath),
    ext: artifactExtension(path),
    category,
    turnId,
    turnIndex,
    added: change.added,
    removed: change.removed,
    binary: change.binary === true,
    isOffice: isOfficeDocumentPath(path),
    canPinDashboard: category === 'html',
  };
}

export function collectSessionArtifacts(
  turns: readonly ChatTurn[],
  cwd?: string,
  changesByTurnId?: ArtifactChangesByTurnId,
): ArtifactItem[] {
  const artifacts = new Map<string, ArtifactItem>();
  for (const [turnIndex, turn] of turns.entries()) {
    const changes = changesByTurnId === undefined ? undefined : typeof changesByTurnId.get === 'function'
      ? changesByTurnId.get(turn.id)
      : Object.hasOwn(changesByTurnId, turn.id)
        ? (changesByTurnId as Readonly<Record<string, readonly TurnFileChange[]>>)[turn.id]
        : undefined;
    for (const change of changes ?? []) {
      const item = artifactFromChange(change, turn.id, turnIndex, cwd);
      artifacts.set(normalizePathKey(item.path), item);
    }
    for (const tool of turn.tools ?? []) {
      const presentation = artifactPresentation(tool);
      if (presentation?.kind !== 'files') continue;
      for (const file of presentation.files) {
        const item = artifactFromChange({ path: file.path, added: 0, removed: 0 }, turn.id, turnIndex, cwd);
        item.name = file.title;
        artifacts.set(normalizePathKey(item.path), item);
      }
    }
  }
  return [...artifacts.values()].toSorted((a, b) => b.turnIndex - a.turnIndex || a.name.localeCompare(b.name) || a.path.localeCompare(b.path));
}

export function collectWorkspaceArtifacts(
  changes: readonly { path: string; status?: string }[],
  cwd?: string,
): ArtifactItem[] {
  const artifacts = new Map<string, ArtifactItem>();
  for (const change of changes) {
    const item = artifactFromChange({ path: change.path, added: 0, removed: 0 }, '', -1, cwd);
    const key = normalizePathKey(item.path);
    if (change.status === 'deleted' || change.status?.trim() === 'D') {
      artifacts.delete(key);
    } else {
      artifacts.set(key, item);
    }
  }
  return [...artifacts.values()].toSorted((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path));
}

function artifactExtension(path: string): string {
  const name = basename(path);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export function classifyArtifactCategory(path: string): ArtifactCategory {
  if (isOfficeDocumentPath(path)) return 'office';
  const ext = artifactExtension(path);
  if (ext === 'html' || ext === 'htm') return 'html';
  if (ext === 'pdf') return 'pdf';
  if (['csv', 'tsv', 'parquet'].includes(ext)) return 'table';
  if (['md', 'mdx', 'txt', 'json'].includes(ext)) return 'doc';
  if (['png', 'jpg', 'jpeg', 'webp', 'svg', 'gif'].includes(ext)) return 'image';
  return 'other';
}

export function filterArtifacts(
  items: readonly ArtifactItem[],
  category: ArtifactCategory | 'all',
  query: string,
): ArtifactItem[] {
  const search = query.trim().toLowerCase();
  return items.filter((item) =>
    (category === 'all' || item.category === category) &&
    (!search || [item.name, item.directory, item.path].some((value) => value.toLowerCase().includes(search))),
  );
}

export function artifactCategoryLabel(category: ArtifactCategory | 'all'): string {
  const labels: Record<ArtifactCategory | 'all', string> = {
    all: '全部',
    html: 'HTML 看板',
    pdf: 'PDF',
    office: 'Office',
    table: '数据表',
    doc: '文档',
    image: '图片',
    other: '其他',
  };
  return labels[category];
}
