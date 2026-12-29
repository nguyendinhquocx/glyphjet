import { describe, expect, it } from "vitest";
import { parseOpenPath } from "../src/ui/code-view";

describe("Code open path", () => {
  it.each([
    [String.raw`C:\repo\hướng dẫn 文件.md`, String.raw`C:\repo\hướng dẫn 文件.md`],
    ['"C:\\repo\\a b.md"', 'C:\\repo\\a b.md'],
    ['file:///C:/repo/h%C6%B0%E1%BB%9Bng%20d%E1%BA%ABn%2520.md', 'C:\\repo\\hướng dẫn%20.md'],
  ])("accepts local input %s", (input, expected) => expect(parseOpenPath(input)).toBe(expected));
  it.each([
    String.raw`\\server\share\a.md`, 'relative/a.md', 'C:\\x.md:42', '[x](C:\\x.md)',
    'https://example.com/a.md', 'file://server/share/a.md', 'file:///C:/x%2Fy.md',
    'file:///C:/broken%ZZ.md', 'C:\\file.md:stream',
  ])("rejects unsafe or ambiguous input %s", (input) => expect(() => parseOpenPath(input)).toThrow());
});
