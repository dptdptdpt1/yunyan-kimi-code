// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { presentationSandbox } from '../src/lib/presentationSandbox';

it('isolates the renderer bootstrap with a fresh nonce, no external resource access, and no document markup interpolation', () => {
  const source = 'export const text = "</script><img src=https://example.invalid/attack>";';
  const html = presentationSandbox(source, 'session-token');
  const document = new DOMParser().parseFromString(html, 'text/html');
  const script = document.querySelector('script')!;
  const policy = document.querySelector('meta[http-equiv="Content-Security-Policy"]')!.getAttribute('content')!;
  expect(document.querySelectorAll('script')).toHaveLength(1);
  expect(document.querySelector('img')).toBeNull();
  expect(policy).toContain(`script-src 'nonce-${script.getAttribute('nonce')}' 'strict-dynamic'`);
  expect(policy).not.toContain("script-src 'unsafe-inline'");
  for (const directive of ['default-src', 'connect-src', 'frame-src', 'object-src', 'base-uri', 'form-action']) expect(policy).toContain(`${directive} 'none'`);
  expect(script.textContent).toContain(encodeURIComponent(source));
  const another = new DOMParser().parseFromString(presentationSandbox(source, 'another-token'), 'text/html');
  expect(another.querySelector('script')!.getAttribute('nonce')).not.toBe(script.getAttribute('nonce'));
});
