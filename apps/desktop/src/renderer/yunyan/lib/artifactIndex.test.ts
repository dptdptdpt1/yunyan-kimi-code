import { describe, expect, it } from 'vitest';
import type { ChatTurn, TurnFileChange } from '@moonshot-ai/app-core/client/types';
import {
  artifactCategoryLabel,
  classifyArtifactCategory,
  collectSessionArtifacts,
  collectWorkspaceArtifacts,
  filterArtifacts,
  type ArtifactCategory,
  type ArtifactItem,
} from './artifactIndex';

describe('classifyArtifactCategory', () => {
  it.each<[ArtifactCategory, string[]]>([
    ['html', ['html', 'htm']],
    ['pdf', ['pdf']],
    ['office', ['docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt']],
    ['table', ['csv', 'tsv', 'parquet']],
    ['doc', ['md', 'mdx', 'txt', 'json']],
    ['image', ['png', 'jpg', 'jpeg', 'webp', 'svg', 'gif']],
    ['other', ['zip', 'ts', 'exe']],
  ])('classifies %s files regardless of extension case', (category, extensions) => {
    for (const extension of extensions) {
      expect(classifyArtifactCategory(`/workspace/report.${extension}`)).toBe(category);
      expect(classifyArtifactCategory(`C:\\workspace\\report.${extension.toUpperCase()}`)).toBe(category);
    }
  });

  it.each(['README', '.json', '/workspace.pdf/README', 'report.pdf.backup', 'report.'])('does not infer a type from %s', (path) => {
    expect(classifyArtifactCategory(path)).toBe('other');
  });
});

describe('collectSessionArtifacts', () => {
  const turns: readonly ChatTurn[] = [
    { id: 'turn-1', role: 'assistant', no: 1, text: '' },
    { id: 'turn-2', role: 'assistant', no: 2, text: '' },
    { id: 'turn-3', role: 'assistant', no: 3, text: '' },
  ];
  const changes: Readonly<Record<string, readonly TurnFileChange[]>> = {
    'turn-1': [
      { path: './reports/brief.md', added: 20, removed: 0 },
      { path: '/workspace/models/valuation.xlsx', added: 0, removed: 0, binary: true },
    ],
    'turn-2': [
      { path: '/workspace/reports/archive/../brief.md', added: 3, removed: 8, binary: true },
      { path: 'dashboards/revenue.HTML', added: 50, removed: 1 },
      { path: 'reports/annual.pdf', added: 0, removed: 0, binary: true },
    ],
  };

  it.each(['map', 'record'] as const)('collects latest file metadata from a %s and orders newest turns first', (kind) => {
    const source = kind === 'map' ? new Map(Object.entries(changes)) : changes;
    const items = collectSessionArtifacts(turns, '/workspace', source);
    expect(items.map((item) => [item.name, item.turnIndex])).toEqual([
      ['annual.pdf', 1],
      ['brief.md', 1],
      ['revenue.HTML', 1],
      ['valuation.xlsx', 0],
    ]);
    expect(items[1]).toEqual({
      path: '/workspace/reports/archive/../brief.md',
      name: 'brief.md',
      directory: 'reports',
      ext: 'md',
      category: 'doc',
      turnId: 'turn-2',
      turnIndex: 1,
      added: 3,
      removed: 8,
      binary: true,
      isOffice: false,
      canPinDashboard: false,
    });
    expect(items[2]).toMatchObject({ category: 'html', ext: 'html', directory: 'dashboards', canPinDashboard: true, binary: false });
    expect(items[3]).toMatchObject({ category: 'office', directory: 'models', isOffice: true, canPinDashboard: false, binary: true });
  });

  it('lists persisted deliveries even when Bash produced no file change records', () => {
    const output = JSON.stringify({ artifact_view: { version: 1, files: [{ path: '/workspace/report.xlsx', title: 'Quarterly report', type: 'xlsx', size: 100, updated_at: null, revision: '1:100' }], primary_path: '/workspace/report.xlsx' } });
    const delivered: ChatTurn = { id: 'delivery', role: 'assistant', no: 1, text: '', tools: [{ id: 'tool', name: 'present_artifact', arg: '{}', status: 'ok', resultText: output }] };
    expect(collectSessionArtifacts([delivered], '/workspace')).toMatchObject([{ path: '/workspace/report.xlsx', name: 'Quarterly report', turnId: 'delivery', category: 'office' }]);
  });

  it('skips absent mappings, unmapped turns and inherited record properties', () => {
    expect(collectSessionArtifacts(turns)).toEqual([]);
    expect(collectSessionArtifacts(turns, '/workspace', {})).toEqual([]);
    expect(collectSessionArtifacts(turns, '/workspace', new Map())).toEqual([]);
    expect(collectSessionArtifacts([], '/workspace', changes)).toEqual([]);
    expect(collectSessionArtifacts([{ id: 'constructor', role: 'assistant', no: 1, text: '' }], undefined, {})).toEqual([]);
  });

  it('deduplicates Windows path separators, dot segments and case while keeping the latest path', () => {
    const items = collectSessionArtifacts(turns, 'C:\\Workspace', new Map([
      ['turn-1', [{ path: 'C:\\Workspace\\Models\\Forecast.XLSX', added: 1, removed: 0 }]],
      ['turn-2', [{ path: 'c:/workspace/models/./forecast.xlsx', added: 4, removed: 2, binary: true }]],
    ]));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ path: 'c:/workspace/models/./forecast.xlsx', directory: 'models', turnId: 'turn-2', turnIndex: 1, added: 4, removed: 2, isOffice: true });
  });

  it('deduplicates UNC paths and preserves case-sensitive POSIX files', () => {
    const items = collectSessionArtifacts(turns, undefined, {
      'turn-1': [{ path: '\\\\server\\share\\report.pdf', added: 0, removed: 0 }],
      'turn-2': [
        { path: '//SERVER/share/report.pdf', added: 2, removed: 1 },
        { path: '/workspace/A.md', added: 1, removed: 0 },
        { path: '/workspace/a.md', added: 1, removed: 0 },
      ],
    });
    expect(items).toHaveLength(3);
    expect(items.find((item) => item.category === 'pdf')).toMatchObject({ turnId: 'turn-2', added: 2 });
  });

  it('keeps outside directories distinct and handles cwd roots and relative paths', () => {
    const source = {
      'turn-1': [
        { path: '/workspace-other/report.md', added: 1, removed: 0 },
        { path: '/workspace/root.txt', added: 1, removed: 0 },
        { path: 'data/table.csv', added: 1, removed: 0 },
      ],
    };
    const items = collectSessionArtifacts(turns, '/workspace/', source);
    expect(items.map((item) => [item.name, item.directory])).toEqual([
      ['report.md', '/workspace-other'],
      ['root.txt', ''],
      ['table.csv', 'data'],
    ]);
    expect(collectSessionArtifacts(turns, undefined, source).find((item) => item.ext === 'csv')?.path).toBe('data/table.csv');
    expect(collectSessionArtifacts(turns, '/', source).find((item) => item.name === 'root.txt')?.directory).toBe('workspace');
  });

  it('does not mutate frozen source turns or changes', () => {
    const turn = Object.freeze({ id: 'turn-1', role: 'assistant' as const, no: 1, text: '' });
    const change = Object.freeze({ path: 'report.pdf', added: 1, removed: 0 });
    const source = Object.freeze({ 'turn-1': Object.freeze([change]) });
    expect(collectSessionArtifacts(Object.freeze([turn]), '/workspace', source)).toHaveLength(1);
    expect(change.path).toBe('report.pdf');
    expect(source['turn-1'][0]).toBe(change);
  });
});

describe('collectWorkspaceArtifacts', () => {
  it('collects and deduplicates workspace files without assigning them to a conversation turn', () => {
    const items = collectWorkspaceArtifacts([
      { path: './reports/brief.pdf' },
      { path: '/workspace/reports/brief.pdf', status: 'modified' },
      { path: 'dashboard.html', status: 'added' },
      { path: 'model.xlsx' },
    ], '/workspace');
    expect(items.map((item) => item.name)).toEqual(['brief.pdf', 'dashboard.html', 'model.xlsx']);
    expect(items.every((item) => item.turnIndex === -1 && item.turnId === '')).toBe(true);
    expect(items[0]?.directory).toBe('reports');
    expect(items[1]?.canPinDashboard).toBe(true);
    expect(items[2]?.isOffice).toBe(true);
  });

  it('removes deleted workspace files instead of offering actions on missing files', () => {
    expect(collectWorkspaceArtifacts([
      { path: 'removed.pdf' },
      { path: './removed.pdf', status: 'deleted' },
      { path: 'removed.xlsx', status: ' D' },
    ])).toEqual([]);
    expect(collectWorkspaceArtifacts([])).toEqual([]);
  });
});

describe('artifactCategoryLabel', () => {
  it.each<[ArtifactCategory | 'all', string]>([
    ['all', '全部'],
    ['html', 'HTML 看板'],
    ['pdf', 'PDF'],
    ['office', 'Office'],
    ['table', '数据表'],
    ['doc', '文档'],
    ['image', '图片'],
    ['other', '其他'],
  ])('labels %s as %s', (category, label) => {
    expect(artifactCategoryLabel(category)).toBe(label);
  });
});

describe('filterArtifacts', () => {
  const items: readonly ArtifactItem[] = [
    {
      path: '/workspace/research/Revenue.HTML',
      name: 'Revenue.HTML',
      directory: 'research',
      ext: 'html',
      category: 'html',
      turnId: 'turn-2',
      turnIndex: 1,
      added: 10,
      removed: 2,
      binary: false,
      isOffice: false,
      canPinDashboard: true,
    },
    {
      path: '/workspace/models/估值.xlsx',
      name: '估值.xlsx',
      directory: 'models',
      ext: 'xlsx',
      category: 'office',
      turnId: 'turn-1',
      turnIndex: 0,
      added: 0,
      removed: 0,
      binary: true,
      isOffice: true,
      canPinDashboard: false,
    },
  ];

  it('filters by category while preserving item identity and order', () => {
    expect(filterArtifacts(items, 'office', '')).toEqual([items[1]]);
    expect(filterArtifacts(items, 'all', '  ')).toEqual(items);
    expect(filterArtifacts(items, 'pdf', '')).toEqual([]);
    expect(filterArtifacts(items, 'html', '')[0]).toBe(items[0]);
  });

  it('searches filenames, display directories and full paths case-insensitively', () => {
    expect(filterArtifacts(items, 'all', ' revenue ')).toEqual([items[0]]);
    expect(filterArtifacts(items, 'all', 'MODELS')).toEqual([items[1]]);
    expect(filterArtifacts(items, 'all', '估值')).toEqual([items[1]]);
    expect(filterArtifacts(items, 'all', '/workspace/')).toEqual(items);
  });

  it('combines category and query without mutating the source', () => {
    expect(filterArtifacts(items, 'html', '估值')).toEqual([]);
    expect(filterArtifacts(items, 'office', '估值')).toEqual([items[1]]);
    expect(items).toHaveLength(2);
    expect(filterArtifacts([], 'all', '')).toEqual([]);
  });
});
