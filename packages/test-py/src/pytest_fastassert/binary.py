"""Which `fastassert` binary the plugin runs (spec, "Test helpers" — Which binary)."""

from __future__ import annotations

import os
import re
from collections.abc import Mapping

# "Blank" is ASCII whitespace only, the same set as the TypeScript helper.
_BLANK = re.compile(r"[ \t\n\r\f\v]*")


def resolve_binary(env: Mapping[str, str] | None = None) -> str:
    """Return ``$FASTASSERT_BIN`` when set and not blank (ASCII whitespace), else ``fastassert``.

    The GitHub Action sets ``$FASTASSERT_BIN`` to the binary it verified.
    """
    bin_ = (os.environ if env is None else env).get("FASTASSERT_BIN")
    return bin_ if bin_ is not None and not _BLANK.fullmatch(bin_) else "fastassert"
