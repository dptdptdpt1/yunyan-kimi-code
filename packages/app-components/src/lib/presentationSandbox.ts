import { v4 as uuid } from 'uuid';
import runtimeSource from './presentationSandboxRuntime.js?raw';

export function presentationSandbox(source: string, channel: string): string {
  const nonce = uuid();
  const moduleUrl = `data:text/javascript;charset=utf-8,${encodeURIComponent(source)}`;
  const script = `\n${runtimeSource}\nrunPresentation(${JSON.stringify(moduleUrl)},${JSON.stringify(channel)})`.replace(/<\/script/gi, '<\\/script');
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}' 'strict-dynamic'; connect-src 'none'; img-src data: blob:; media-src data: blob:; font-src data: blob:; style-src 'unsafe-inline'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"><style>html,body{margin:0;background:#f6f7f9;height:100%;overflow:auto}#slides{min-height:calc(100% - 88px);margin:16px 16px 72px;box-sizing:border-box}</style></head><body><div id="slides"></div><script type="module" nonce="${nonce}">${script}</script></body></html>`;
}
