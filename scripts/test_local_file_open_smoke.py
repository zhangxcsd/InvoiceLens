"""Smoke: open_path_with_default_app validates path/suffix; does not require a real Excel app."""

from __future__ import annotations

import sys
import tempfile
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


def main() -> None:
    from src.local_api.native_dialogs import open_path_with_default_app

    missing = open_path_with_default_app(str(Path(tempfile.gettempdir()) / "no-such-invoicelens.xlsx"))
    assert missing.get("ok") is False, missing
    assert "不存在" in str((missing.get("error") or {}).get("message") or "")

    with tempfile.TemporaryDirectory() as td:
        root = Path(td)
        not_file = open_path_with_default_app(str(root))
        assert not_file.get("ok") is False, not_file

        txt = root / "notes.txt"
        txt.write_text("x", encoding="utf-8")
        bad_suffix = open_path_with_default_app(str(txt))
        assert bad_suffix.get("ok") is False, bad_suffix
        assert "Excel" in str((bad_suffix.get("error") or {}).get("message") or "")

        xlsx = root / "sample.xlsx"
        xlsx.write_bytes(b"PK")
        with mock.patch("os.startfile") as startfile, mock.patch(
            "platform.system", return_value="Windows"
        ):
            ok = open_path_with_default_app(str(xlsx))
            assert ok.get("ok") is True, ok
            startfile.assert_called_once()

    print("ok: local-file open smoke")


if __name__ == "__main__":
    main()
