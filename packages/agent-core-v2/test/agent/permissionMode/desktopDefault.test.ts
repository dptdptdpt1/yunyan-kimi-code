import { expect, it } from 'vitest';
import { initialPermissionMode } from '#/agent/permissionMode/configSection';

it('starts desktop sessions in auto mode when no default permission mode is configured', () => {
  expect(initialPermissionMode(undefined, 'desktop')).toBe('auto');
});

it('keeps the CLI without a default and lets configuration override the desktop default', () => {
  expect(initialPermissionMode(undefined, 'cli')).toBeUndefined();
  expect(initialPermissionMode('manual', 'desktop')).toBe('manual');
  expect(initialPermissionMode('yolo', 'cli')).toBe('yolo');
});
