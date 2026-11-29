"""Smoke: open_ods_dir_in_explorer only targets effective ODS root; missing dir fails safely."""

from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


def main() -> None:
    from src.local_api.ods_preview import open_ods_dir_in_explorer

    with tempfile.TemporaryDirectory() as td:
        root = Path(td) / "ods"
        with mock.patch.dict(os.environ, {"INVOICELENS_ODS_DIR": str(root)}):
            r0 = open_ods_dir_in_explorer()
            assert r0.get("ok") is False, r0
            assert "不存在" in str((r0.get("error") or {}).get("message") or "")

            root.mkdir(parents=True, exist_ok=True)
            with mock.patch(
                "src.local_api.native_dialogs.reveal_in_file_manager",
                return_value={"ok": True, "path": str(root.resolve())},
            ) as reveal:
                r1 = open_ods_dir_in_explorer()
                assert r1.get("ok") is True, r1
                assert Path(str(r1.get("ods_dir"))).resolve() == root.resolve()
                reveal.assert_called_once()

            # 不接受客户端任意路径：无位置参数
            assert open_ods_dir_in_explorer.__code__.co_argcount == 0

    print("ok: ods open-dir smoke")


if __name__ == "__main__":
    main()
