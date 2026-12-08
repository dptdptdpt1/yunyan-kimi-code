// @vitest-environment jsdom
import { createApp, nextTick, type App } from 'vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createKimiI18n } from '@moonshot-ai/app-i18n';
import { useConfirmDialog } from '@moonshot-ai/app-client/composables';
import ResearchDashboardView from './components/ResearchDashboardView.vue';
import { resetDashboardsForTest, useDashboards } from './composables/useDashboards';

let app: App;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  resetDashboardsForTest();
  localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  app.unmount();
  host.remove();
  resetDashboardsForTest();
  vi.unstubAllGlobals();
});

it('creates a board with an unsent draft, then renames and removes it from the board menu', async () => {
  const send = vi.fn();
  app = createApp(ResearchDashboardView, { onCreateWithPrompt: send });
  app.use(createKimiI18n({ locale: 'zh' }));
  app.mount(host);
  host.querySelector<HTMLButtonElement>('[aria-label="新建看板"]')!.click();
  await nextTick();
  const input = host.querySelector<HTMLTextAreaElement>('[aria-label="描述你想搭建的小组件"]')!;
  expect(input.value).toContain('先问我几个问题');
  expect(send).not.toHaveBeenCalled();
  const state = useDashboards();
  const id = state.activeBoardId.value;
  host.querySelector<HTMLButtonElement>('[aria-label="更多看板操作"]')!.click();
  await nextTick();
  [...document.querySelectorAll<HTMLButtonElement>('[aria-label="看板操作"] button')].find((button) => button.textContent?.includes('编辑看板名称'))!.click();
  await nextTick();
  const name = document.querySelector<HTMLInputElement>('[aria-label="看板名称"]')!;
  name.value = '季度观察';
  name.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('.rename-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await nextTick();
  expect(state.activeBoardName.value).toBe('季度观察');
  expect(state.activeBoardId.value).toBe(id);
  host.querySelector<HTMLButtonElement>('[aria-label="更多看板操作"]')!.click();
  await nextTick();
  [...document.querySelectorAll<HTMLButtonElement>('[aria-label="看板操作"] button')].find((button) => button.textContent?.includes('删除看板'))!.click();
  await nextTick();
  expect(state.activeBoardId.value).toBe(id);
  expect(useConfirmDialog().current.value?.title).toBe('删除「季度观察」？');
  useConfirmDialog().settle(true);
  await nextTick();
  expect(state.activeBoardId.value).toBe('onboarding');
  expect(state.boardTabs.value.some((board) => board.id === id)).toBe(false);
});
