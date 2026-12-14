// tests/copy-queue.test.ts — Task 8: tuần tự hoá clipboard phía JS.
// Khoá cả hai nhánh race A/B:
//   (1) A fetch xong sau B (A chưa phát lệnh ghi khi B đã ghi) -> A bị huỷ,
//       lệnh ghi của A không bao giờ phát, clipboard cuối thuộc B.
//   (2) A đã phát copy_glyph nhưng hoàn tất chậm -> B đợi A xong rồi ghi
//       đè cuối; lỗi của A không làm queue kẹt trước B.

import { describe, expect, it } from "vitest";
import { createCopySequencer } from "../src/copy-queue";

function deferred<T = void>(): {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
} {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("copy sequencer (serialize + last-click-wins)", () => {
  it("nhánh 1: A chưa phát khi bị B supersede -> không phát lệnh ghi của A", async () => {
    const sequencer = createCopySequencer();
    let clipboard = "";
    const writes: string[] = [];

    const seqA = sequencer.begin();
    const seqB = sequencer.begin();

    // B "fetch xong trước": phát lệnh ghi và hoàn tất.
    const outcomeB = await sequencer.execute(seqB, async () => {
      writes.push("B");
      clipboard = "B-svg";
    });
    expect(outcomeB).toBe("done");

    // A fetch xong sau: execute phải huỷ, write không được gọi.
    const outcomeA = await sequencer.execute(seqA, async () => {
      writes.push("A");
      clipboard = "A-svg";
    });
    expect(outcomeA).toBe("superseded");
    expect(writes).toEqual(["B"]);
    expect(clipboard).toBe("B-svg");
  });

  it("nhánh 2: A đã phát nhưng chậm -> B đợi, ghi đè cuối; tối đa 1 lệnh bay", async () => {
    const sequencer = createCopySequencer();
    let clipboard = "";
    let inFlight = 0;
    let maxInFlight = 0;
    const gateA = deferred();
    const writes: string[] = [];

    const track = async (label: string, gate?: Promise<void>) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      if (gate) await gate;
      writes.push(label);
      clipboard = `${label}-svg`;
      inFlight -= 1;
    };

    const seqA = sequencer.begin();
    const promiseA = sequencer.execute(seqA, () => track("A", gateA.promise));
    await tick(); // A đã phát lệnh ghi, đang bay
    const seqB = sequencer.begin();
    const promiseB = sequencer.execute(seqB, () => track("B"));
    await tick();
    expect(writes).toEqual([]); // B chưa phát vì A đang bay

    gateA.resolve();
    expect(await promiseA).toBe("superseded"); // A xong nhưng không còn mới nhất
    expect(await promiseB).toBe("done");
    expect(writes).toEqual(["A", "B"]);
    expect(clipboard).toBe("B-svg");
    expect(maxInFlight).toBe(1);
  });

  it("lỗi của A đã supersede không throw, không kẹt queue trước B", async () => {
    const sequencer = createCopySequencer();
    let clipboard = "";
    const gateA = deferred();
    const seqA = sequencer.begin();
    const promiseA = sequencer.execute(seqA, async () => {
      await gateA.promise;
      throw new Error("clipboard busy");
    });
    await tick();
    const seqB = sequencer.begin();
    const promiseB = sequencer.execute(seqB, async () => {
      clipboard = "B-svg";
    });
    gateA.reject(new Error("clipboard busy"));
    expect(await promiseA).toBe("superseded");
    expect(await promiseB).toBe("done");
    expect(clipboard).toBe("B-svg");
  });

  it("lỗi của request mới nhất thì throw (caller hiện Copy failed), request sau vẫn chạy", async () => {
    const sequencer = createCopySequencer();
    const seqA = sequencer.begin();
    await expect(
      sequencer.execute(seqA, async () => {
        throw new Error("nope");
      })
    ).rejects.toThrow("nope");

    const seqB = sequencer.begin();
    await expect(
      sequencer.execute(seqB, async () => undefined)
    ).resolves.toBe("done");
  });

  it("feedback chỉ sau lệnh cuối: request cũ resolve superseded chứ không done", async () => {
    const sequencer = createCopySequencer();
    const seqA = sequencer.begin();
    const promiseA = sequencer.execute(seqA, async () => undefined);
    const seqB = sequencer.begin();
    const promiseB = sequencer.execute(seqB, async () => undefined);
    // Chỉ B (lệnh ghi cuối cùng) được khẳng định done.
    expect(await promiseB).toBe("done");
    expect(await promiseA).toBe("superseded");
  });
});
