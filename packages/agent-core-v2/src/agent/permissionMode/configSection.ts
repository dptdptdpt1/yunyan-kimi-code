import { z } from 'zod';

import { registerConfigSection } from '#/app/config/configSectionContributions';

export const DEFAULT_PERMISSION_MODE_SECTION = 'defaultPermissionMode';

export const DefaultPermissionModeSchema = z.enum(['manual', 'auto', 'yolo']);

registerConfigSection(DEFAULT_PERMISSION_MODE_SECTION, DefaultPermissionModeSchema);

export function initialPermissionMode<T extends string>(configured: T | undefined, experimentalProfile: string | undefined): T | 'auto' | undefined {
  return configured ?? (experimentalProfile === 'desktop' ? 'auto' : undefined);
}
