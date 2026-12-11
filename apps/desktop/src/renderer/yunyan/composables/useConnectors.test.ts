import { expect, it } from 'vitest';
import { parseMcpServersJson } from './useConnectors';

it('parses mcpServers, VS Code servers and bare maps into connector inputs', () => {
  expect(parseMcpServersJson('{"mcpServers":{"a":{"url":"https://a.example.test/mcp","type":"streamable-http"}}}')).toEqual([{ name: 'a', transport: 'http', url: 'https://a.example.test/mcp', headers: {} }]);
  expect(parseMcpServersJson('{"servers":{"b":{"command":"npx","args":["-y","pkg"]}}}')).toEqual([{ name: 'b', transport: 'stdio', command: 'npx', args: ['-y', 'pkg'], env: {} }]);
  expect(parseMcpServersJson('{"c":{"serverUrl":"https://c.example.test/sse","transport":"sse"}}')).toEqual([{ name: 'c', transport: 'sse', url: 'https://c.example.test/sse', headers: {} }]);
});

it('explains invalid connector JSON instead of guessing', () => {
  expect(() => parseMcpServersJson('{oops')).toThrow('JSON 格式有误');
  expect(() => parseMcpServersJson('{"mcpServers":{}}')).toThrow('没有找到任何连接器配置');
  expect(() => parseMcpServersJson('{"mcpServers":{"x":{"url":"ftp://x"}}}')).toThrow('连接器“x”缺少 command 或 http(s) 的 url');
  expect(() => parseMcpServersJson('{"mcpServers":{"x":{"command":"uvx","args":"bad"}}}')).toThrow('args 必须是字符串数组');
  expect(() => parseMcpServersJson('{"mcpServers":{"x":{"url":"https://x.example.test","headers":{"k":1}}}}')).toThrow('headers 的值必须是字符串');
});
