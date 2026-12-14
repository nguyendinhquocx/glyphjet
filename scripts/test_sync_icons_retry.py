"""Test rename_with_retry + swap rollback của sync_icons.py (SPEC-2026-12-14 Task 4c).

Chạy độc lập: py -3.13 scripts/test_sync_icons_retry.py
Ba nhánh: lock nhả trong cửa sổ retry -> thành công; lock giữ quá deadline
(cấu hình ngắn qua tham số/env) -> fail đúng hạn, cây cũ nguyên vẹn; lỗi ở
rename thứ hai -> rollback đưa backup trở lại nguyên vẹn.
"""
from __future__ import annotations

import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import sync_icons  # noqa: E402

REAL_RENAME = Path.rename


def _write(path: Path, text: str) -> None:
    path.mkdir(parents=True, exist_ok=True)
    (path / "marker.txt").write_text(text, encoding="utf-8")


class RenameRetryTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(prefix="sync-icons-retry-")
        self.root = Path(self._tmp.name)
        self._env = os.environ.get(sync_icons.RENAME_TIMEOUT_ENV)
        os.environ[sync_icons.RENAME_TIMEOUT_ENV] = "0.3"

    def tearDown(self) -> None:
        if self._env is None:
            os.environ.pop(sync_icons.RENAME_TIMEOUT_ENV, None)
        else:
            os.environ[sync_icons.RENAME_TIMEOUT_ENV] = self._env
        self._tmp.cleanup()

    def test_default_deadline_is_60s(self) -> None:
        os.environ.pop(sync_icons.RENAME_TIMEOUT_ENV, None)
        self.assertEqual(sync_icons._rename_timeout_s(None), 60.0)
        with self.assertRaises(ValueError):
            sync_icons._rename_timeout_s(-1)

    def test_lock_releases_within_window_succeeds(self) -> None:
        src, dst = self.root / "src", self.root / "dst"
        _write(src, "new")
        calls = {"n": 0}

        def flaky(self_path: Path, target, *args, **kwargs):
            calls["n"] += 1
            if calls["n"] <= 3:
                raise PermissionError("locked by AV (simulated)")
            return REAL_RENAME(self_path, target, *args, **kwargs)

        with mock.patch.object(Path, "rename", flaky):
            sync_icons.rename_with_retry(src, dst, timeout_s=5, initial_delay_s=0.01)
        self.assertEqual((dst / "marker.txt").read_text(encoding="utf-8"), "new")
        self.assertGreaterEqual(calls["n"], 4)

    def test_lock_past_deadline_fails_tree_intact(self) -> None:
        src, dst = self.root / "src", self.root / "dst"
        _write(src, "old")

        def locked(self_path: Path, target, *args, **kwargs):
            raise PermissionError("still locked (simulated)")

        start = time.monotonic()
        with mock.patch.object(Path, "rename", locked):
            with self.assertRaises(OSError) as ctx:
                sync_icons.rename_with_retry(src, dst, timeout_s=0.3, initial_delay_s=0.05)
        elapsed = time.monotonic() - start
        self.assertLess(elapsed, 5.0)
        self.assertIn("still locked (simulated)", str(ctx.exception))
        self.assertEqual((src / "marker.txt").read_text(encoding="utf-8"), "old")
        self.assertFalse(dst.exists())

    def test_second_rename_error_rolls_back(self) -> None:
        out_dir, staging = self.root / "icons", self.root / "icons.staging-1"
        _write(out_dir, "old-tree")
        _write(staging, "new-tree")

        def fail_second(self_path: Path, target, *args, **kwargs):
            if Path(self_path) == staging:
                raise PermissionError("second rename locked (simulated)")
            return REAL_RENAME(self_path, target, *args, **kwargs)

        with mock.patch.object(Path, "rename", fail_second):
            with self.assertRaises(OSError):
                sync_icons.swap_staging_into_place(staging, out_dir)
        # Backup đã được đưa trở lại: cây cũ nguyên vẹn, không còn backup sót.
        self.assertEqual((out_dir / "marker.txt").read_text(encoding="utf-8"), "old-tree")
        self.assertFalse(list(self.root.glob("icons.backup-*")))

    def test_swap_success_replaces_output(self) -> None:
        out_dir, staging = self.root / "icons", self.root / "icons.staging-1"
        _write(out_dir, "old-tree")
        _write(staging, "new-tree")
        sync_icons.swap_staging_into_place(staging, out_dir)
        self.assertEqual((out_dir / "marker.txt").read_text(encoding="utf-8"), "new-tree")
        self.assertFalse(staging.exists())
        self.assertFalse(list(self.root.glob("icons.backup-*")))


if __name__ == "__main__":
    unittest.main(verbosity=2)
