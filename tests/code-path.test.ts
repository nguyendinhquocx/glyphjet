import { describe, expect, it } from "vitest";
import { inferWrappedJoinVariants, parseOpenPath, WRAPPED_MAX_CANDIDATES } from "../src/ui/code-view";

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

describe("Wrapped path join variants", () => {
  it("joins an indentation-wrapped paste by removing or spacing each break", () => {
    expect(inferWrappedJoinVariants("D:\\repo\\docs\\sp\n    ecs\\.working\\SPEC.md")).toEqual([
      "D:\\repo\\docs\\specs\\.working\\SPEC.md",
      "D:\\repo\\docs\\sp ecs\\.working\\SPEC.md",
    ]);
  });

  it("treats CRLF as one boundary and lone CR as a break", () => {
    expect(inferWrappedJoinVariants("C:\\a\r\nb.md")).toEqual(["C:\\ab.md", "C:\\a b.md"]);
    expect(inferWrappedJoinVariants("C:\\a\rb.md")).toEqual(["C:\\ab.md", "C:\\a b.md"]);
  });

  it("keeps existing spaces elsewhere verbatim", () => {
    expect(inferWrappedJoinVariants("C:\\my docs\\x\ny.md")).toEqual([
      "C:\\my docs\\xy.md",
      "C:\\my docs\\x y.md",
    ]);
  });

  it("collapses break hugging whitespace (tabs, trailing space) into one zone", () => {
    expect(inferWrappedJoinVariants("C:\\a\n\t\tb.md")).toEqual(["C:\\ab.md", "C:\\a b.md"]);
    expect(inferWrappedJoinVariants("C:\\a \n b.md")).toEqual(["C:\\ab.md", "C:\\a b.md"]);
  });

  it("handles a trailing newline and a soft wrap without indentation", () => {
    expect(inferWrappedJoinVariants("C:\\a.md\n")).toEqual(["C:\\a.md", "C:\\a.md "]);
    expect(inferWrappedJoinVariants("C:\\Progr\nam Files\\a.md")).toEqual([
      "C:\\Program Files\\a.md",
      "C:\\Progr am Files\\a.md",
    ]);
  });

  it("expands combinatorially in a deterministic order (all-removals first)", () => {
    expect(inferWrappedJoinVariants("a\nb\nc")).toEqual(["abc", "a bc", "ab c", "a b c"]);
  });

  it("rejects excessive wraps explicitly at the shared 16-candidate cap", () => {
    expect(WRAPPED_MAX_CANDIDATES).toBe(16);
    expect(inferWrappedJoinVariants("a\nb\nc\nd\ne\nf")).toBeNull(); // 5 breaks → 32
    const fourBreaks = inferWrappedJoinVariants("a\nb\nc\nd\ne");
    expect(fourBreaks).not.toBeNull();
    expect(fourBreaks).toHaveLength(16);
  });

  it("returns no variants when the text has no real line break", () => {
    expect(inferWrappedJoinVariants("C:\\plain path.md")).toEqual([]);
  });
});
