// copy-queue.ts — tuần tự hoá ghi clipboard phía JS (SPEC đợt 2 Task 8).
//
// Vì lệnh Rust copy_glyph ghi side effect ngay khi phát, bỏ qua Promise
// result của request cũ KHÔNG đủ: phải kiểm tra sequence ngay trước khi
// phát lệnh ghi và chỉ cho tối đa 1 lệnh đang bay.
//   - begin(): cấp sequence mới nhất (gọi ngay khi click, trước cả fetch).
//   - execute(seq, write): nối vào chuỗi tuần tự.
//       request chưa phát mà đã bị supersede -> huỷ, không phát lệnh ghi.
//       request đã phát, xong thì ghi đè bằng request mới nếu có.
//       lỗi của request đã supersede -> nuốt thành "superseded" (không
//       hiện feedback cũ đè trạng thái mới, không làm queue kẹt).
//       lỗi của request mới nhất -> throw để caller hiện Copy failed.
//   Feedback chỉ khẳng định sau khi lệnh ghi cuối cùng hoàn tất: caller
//   chỉ show success khi execute resolve "done".

export type CopyOutcome = "done" | "superseded";

export interface CopySequencer {
  begin(): number;
  latest(): number;
  execute(seq: number, write: () => Promise<void>): Promise<CopyOutcome>;
}

export function createCopySequencer(): CopySequencer {
  let latestSeq = 0;
  let chain: Promise<unknown> = Promise.resolve();

  return {
    begin(): number {
      latestSeq += 1;
      return latestSeq;
    },
    latest(): number {
      return latestSeq;
    },
    execute(seq: number, write: () => Promise<void>): Promise<CopyOutcome> {
      const task = async (): Promise<CopyOutcome> => {
        if (seq !== latestSeq) return "superseded";
        try {
          await write();
        } catch (error) {
          if (seq !== latestSeq) return "superseded";
          throw error;
        }
        return seq === latestSeq ? "done" : "superseded";
      };
      const result = chain.then(task, task);
      // Chuỗi tuần tự không được kẹt vì một request lỗi.
      chain = result.then(
        () => undefined,
        () => undefined
      );
      return result;
    },
  };
}
