"""sync_icons.py — sinh compact icon index + asset tĩnh cho app từ web checkout.

Nguồn: output catalog của web (icon.quoc.app) tại <web>/public/catalogs/ —
manifest.json + <catalogId>/index.json + file SVG theo assetUrl versioned.
Đích: public/icons/ (gitignored, Vite copy vào dist lúc build):
  - index.json: compact tuples [catalogId, catalogVersion, localId,
    searchText, category|null, variantMask, defaultVariantId]
  - catalogs/<id>/<version>/icons/<variant>/<localId>.svg (chỉ asset được
    index tham chiếu trong scope: Tabler outline+filled, Material outlined;
    tuyệt đối 0 file rounded/sharp)

env GLYPHJET_WEB_DATA trỏ web checkout (mặc định checkout kề bên
D:/pcloud/workspace/code/website/icon). Chấp nhận cả trỏ thẳng thư mục
public/ hoặc catalogs/. Chạy trước `pnpm tauri build` trên máy maintainer
local (OQ1 đã chốt); CI không cần assets tồn tại vì runtime chỉ fetch
index lúc vào Icons view.

Fail cứng (exit 1, output cũ nguyên vẹn nhờ staging dir) khi: thiếu
manifest/index/file asset, catalogRevision lệch giữa manifest và index,
defaultVariantId không nằm trong variants của item, assetUrl sai quy ước
versioned, hoặc checksum từng asset lệch (khi manifest nguồn có checksum
cho asset đó — hiện web không cấp checksum từng file nên bước này chỉ áp
khi trường xuất hiện).

variantMask: bit i (1<<i) theo thứ tự cố định từng catalog ở CATALOGS —
PHẢI khớp hằng số tương ứng trong src/icon-catalog.ts.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_WEB = Path(r"D:/pcloud/workspace/code/website/icon")
OUT_DIR = ROOT / "public" / "icons"

# catalogId -> variant được copy, theo thứ tự bit của variantMask.
CATALOGS: dict[str, list[str]] = {
    "tabler": ["outline", "filled"],
    "material-symbols": ["outlined"],
}

LOCAL_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*$")


RENAME_TIMEOUT_ENV = "GLYPHJET_SYNC_RENAME_TIMEOUT_S"
DEFAULT_RENAME_TIMEOUT_S = 60.0


def _rename_timeout_s(timeout_s: float | None) -> float:
    if timeout_s is not None:
        value = float(timeout_s)
    else:
        raw = os.environ.get(RENAME_TIMEOUT_ENV)
        if raw is None or not raw.strip():
            value = DEFAULT_RENAME_TIMEOUT_S
        else:
            try:
                value = float(raw)
            except ValueError as exc:
                raise ValueError(f"{RENAME_TIMEOUT_ENV} must be a number of seconds: {raw!r}") from exc
    if value < 0:
        raise ValueError(f"rename timeout must be >= 0 seconds: {value!r}")
    return value


def rename_with_retry(
    src: Path,
    dst: Path,
    attempts: int | None = None,
    timeout_s: float | None = None,
    initial_delay_s: float = 0.5,
    max_delay_s: float = 5.0,
    _sleep=time.sleep,
    _monotonic=time.monotonic,
) -> None:
    """Rename thư mục trên Windows hay bị chặn lâu bởi AV/pCloud sync/rclone
    hoặc dev server đang giữ handle — retry theo deadline cấu hình được
    (mặc định ~60s, env GLYPHJET_SYNC_RENAME_TIMEOUT_S ghi đè) với backoff
    tăng dần, rồi fail cứng kèm lỗi cuối cùng. Retry chỉ giảm thiểu, không
    cam kết chữa mọi khoá file.

    `attempts` (nếu truyền) là trần số lượt phụ thêm tương thích ngược;
    mặc định không trần lượt — deadline quyết định."""
    timeout = _rename_timeout_s(timeout_s)
    deadline = _monotonic() + timeout
    delay = max(0.0, float(initial_delay_s))
    attempt = 0
    last_error: OSError | None = None
    while True:
        attempt += 1
        try:
            src.rename(dst)
            return
        except OSError as error:
            last_error = error
            if attempts is not None and attempt >= attempts:
                break
            remaining = deadline - _monotonic()
            if remaining <= 0:
                break
            _sleep(min(delay, remaining))
            delay = min(max_delay_s, delay * 2 if delay > 0 else initial_delay_s)
    message = (
        f"rename_with_retry: giving up after {attempt} attempt(s) over {timeout:g}s: "
        f"{src} -> {dst}: last error: {last_error}"
    )
    print(f"ERROR: {message}", file=sys.stderr)
    raise OSError(message) from last_error


def swap_staging_into_place(staging: Path, out_dir: Path) -> None:
    """Thay output cũ bằng staging theo kiểu có rollback: output cũ chỉ bị
    rename sang backup sau khi staging đã sẵn sàng; rename staging lỗi ->
    trả backup về nguyên vẹn. Rename backup lỗi lần đầu -> fail cứng với
    output cũ nguyên vẹn (chưa bị đụng)."""
    backup: Path | None = None
    if out_dir.exists():
        backup = out_dir.with_name(f"icons.backup-{os.getpid()}")
        if backup.exists():
            shutil.rmtree(backup)
        rename_with_retry(out_dir, backup)
    try:
        rename_with_retry(staging, out_dir)
    except OSError:
        if backup is not None and backup.exists() and not out_dir.exists():
            try:
                rename_with_retry(backup, out_dir)
            except OSError as rollback_error:
                print(
                    f"ERROR: rollback failed: {backup} -> {out_dir}: {rollback_error}; "
                    f"backup preserved at {backup}",
                    file=sys.stderr,
                )
                raise OSError(
                    f"rollback failed: backup preserved at {backup} (restore manually): {rollback_error}"
                ) from rollback_error
        raise
    if backup is not None:
        shutil.rmtree(backup, ignore_errors=True)


def fail(message: str) -> None:
    print(f"ERROR: {message}", file=sys.stderr)
    raise SystemExit(1)


def resolve_catalogs_dir() -> Path:
    raw = os.environ.get("GLYPHJET_WEB_DATA") or (sys.argv[1] if len(sys.argv) > 1 else None)
    base = Path(raw) if raw else DEFAULT_WEB
    for candidate in (base / "public" / "catalogs", base / "catalogs", base):
        if (candidate / "manifest.json").exists():
            return candidate
    fail(f"catalogs dir with manifest.json not found under {base} (set GLYPHJET_WEB_DATA to the web checkout)")
    raise AssertionError  # unreachable; fail() exits


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def asset_checksum(variant: dict) -> str | None:
    for key in ("sha256", "checksum", "hash"):
        value = variant.get(key)
        if isinstance(value, str) and value:
            return value.lower()
    return None


def main() -> int:
    catalogs_dir = resolve_catalogs_dir()
    public_dir = catalogs_dir.parent
    manifest = json.loads((catalogs_dir / "manifest.json").read_text(encoding="utf-8"))
    if manifest.get("schemaVersion") != 1:
        fail(f"unsupported manifest schemaVersion: {manifest.get('schemaVersion')!r}")
    manifest_by_id = {entry.get("id"): entry for entry in manifest.get("catalogs", [])}
    top_revision = manifest.get("catalogRevision")

    # ---- Validate toàn bộ trước khi đụng output (staging ở dưới lo phần copy) ----
    plan: list[dict] = []  # {catalogId, version, rows, copies[(src, dst_rel)]}
    total_rows = 0
    for catalog_id, allowed_variants in CATALOGS.items():
        entry = manifest_by_id.get(catalog_id)
        if not entry:
            fail(f"catalog {catalog_id!r} missing from web manifest")
        version = entry.get("version")
        if not version:
            fail(f"catalog {catalog_id!r} has no version in web manifest")
        index_path = catalogs_dir / catalog_id / "index.json"
        if not index_path.exists():
            fail(f"index not found: {index_path}")
        index = json.loads(index_path.read_text(encoding="utf-8"))
        if index.get("catalogId") != catalog_id:
            fail(f"{catalog_id}: index catalogId {index.get('catalogId')!r} != manifest id")
        revision = index.get("catalogRevision")
        if revision != entry.get("catalogRevision") or (top_revision and revision != top_revision):
            fail(
                f"{catalog_id}: catalogRevision mismatch (index={revision!r}, "
                f"manifest entry={entry.get('catalogRevision')!r}, manifest top={top_revision!r})"
            )
        items = index.get("items")
        if not isinstance(items, list) or index.get("itemCount") != len(items):
            fail(f"{catalog_id}: itemCount {index.get('itemCount')!r} != len(items) {len(items) if isinstance(items, list) else 'n/a'}")

        seen: set[str] = set()
        rows: list[list] = []
        copies: list[tuple[Path, str]] = []
        for item in items:
            local_id = item.get("localId")
            if not isinstance(local_id, str) or not LOCAL_ID_RE.match(local_id) or ".." in local_id:
                fail(f"{catalog_id}: unsafe/invalid localId {local_id!r}")
            if local_id in seen:
                fail(f"{catalog_id}: duplicate localId {local_id!r}")
            seen.add(local_id)
            search_text = item.get("searchText")
            if not isinstance(search_text, str) or not search_text.strip():
                fail(f"{catalog_id}/{local_id}: empty searchText")
            category = item.get("category")
            if category is not None and not isinstance(category, str):
                fail(f"{catalog_id}/{local_id}: category must be string|null, got {type(category).__name__}")

            variants = item.get("variants") or []
            by_id = {v.get("id"): v for v in variants if isinstance(v, dict)}
            default_variant = item.get("defaultVariantId")
            if default_variant not in allowed_variants:
                fail(f"{catalog_id}/{local_id}: defaultVariantId {default_variant!r} outside copied scope {allowed_variants}")
            if default_variant not in by_id:
                fail(f"{catalog_id}/{local_id}: defaultVariantId {default_variant!r} not present in variants {sorted(by_id)}")

            mask = 0
            for bit, variant_id in enumerate(allowed_variants):
                variant = by_id.get(variant_id)
                if variant is None:
                    continue
                mask |= 1 << bit
                asset_url = variant.get("assetUrl")
                # Khớp tuyệt đối đường dẫn runtime tự dựng (assetUrlFor phía
                # TS): lỏng hơn (prefix/suffix) sẽ lọt thư mục trung gian
                # khiến asset copy về không nằm đúng chỗ runtime fetch.
                expected_url = f"/catalogs/{catalog_id}/{version}/icons/{variant_id}/{local_id}.svg"
                if asset_url != expected_url:
                    fail(f"{catalog_id}/{local_id}: assetUrl {asset_url!r} != expected {expected_url!r}")
                src = public_dir / asset_url.lstrip("/")
                if not src.exists():
                    fail(f"{catalog_id}/{local_id}: asset file missing: {src}")
                if src.stat().st_size == 0:
                    fail(f"{catalog_id}/{local_id}: asset file empty: {src}")
                head = src.read_bytes()[:2048].decode("utf-8", errors="replace")
                if "<svg" not in head:
                    fail(f"{catalog_id}/{local_id}: asset is not SVG (no <svg in head): {src}")
                expected_checksum = asset_checksum(variant)
                if expected_checksum and sha256_of(src) != expected_checksum:
                    fail(f"{catalog_id}/{local_id}: sha256 mismatch for {src}")
                dst_rel = asset_url.lstrip("/")
                copies.append((src, dst_rel))
            if mask == 0:
                fail(f"{catalog_id}/{local_id}: no variant in copied scope {allowed_variants}")
            rows.append([catalog_id, version, local_id, search_text, category, mask, default_variant])

        rows.sort(key=lambda row: row[2])
        plan.append({"catalogId": catalog_id, "version": version, "rows": rows, "copies": copies})
        total_rows += len(rows)
        print(f"{catalog_id}@{version}: {len(rows)} items, {len(copies)} assets validated")

    # ---- Ghi vào staging, xong mới thay output cũ ----
    staging = OUT_DIR.with_name(f"icons.staging-{os.getpid()}")
    if staging.exists():
        shutil.rmtree(staging)
    try:
        copied_files = 0
        copied_bytes = 0
        for entry_plan in plan:
            for src, dst_rel in entry_plan["copies"]:
                dst = staging / dst_rel
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(src, dst)
                copied_files += 1
                copied_bytes += dst.stat().st_size
        # Chốt scope: cây sinh ra không được chứa rounded/sharp của Material.
        for forbidden in ("rounded", "sharp"):
            bad = staging / "catalogs" / "material-symbols"
            if bad.exists() and any(bad.rglob(f"{forbidden}/*.svg")):
                fail(f"staging contains forbidden Material variant dir: {forbidden}")
        compact = {
            "schemaVersion": 1,
            "catalogRevision": top_revision,
            "items": [row for entry_plan in plan for row in entry_plan["rows"]],
        }
        (staging / "index.json").write_text(
            json.dumps(compact, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8"
        )
        # Thay output theo kiểu có rollback (xem swap_staging_into_place).
        swap_staging_into_place(staging, OUT_DIR)
    except SystemExit:
        if staging.exists():
            shutil.rmtree(staging, ignore_errors=True)
        raise
    except OSError as error:
        if staging.exists():
            shutil.rmtree(staging, ignore_errors=True)
        fail(f"writing output failed: {error}")

    index_bytes = (OUT_DIR / "index.json").stat().st_size
    print(
        f"OK: {copied_files} assets ({copied_bytes} bytes) + compact index "
        f"({total_rows} rows, {index_bytes} bytes) -> {OUT_DIR} (revision {top_revision})"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
