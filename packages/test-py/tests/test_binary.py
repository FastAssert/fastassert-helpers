"""Spec, "Test helpers" — Which binary: $FASTASSERT_BIN when set, else `fastassert` on PATH.
A blank value (ASCII whitespace only) must never become the command to run."""

import pytest

from pytest_fastassert.binary import resolve_binary


@pytest.mark.parametrize(
    ("env", "want"),
    [
        ({"FASTASSERT_BIN": "/opt/fa/fastassert"}, "/opt/fa/fastassert"),
        ({}, "fastassert"),
        ({"FASTASSERT_BIN": ""}, "fastassert"),
        ({"FASTASSERT_BIN": "   "}, "fastassert"),
        ({"FASTASSERT_BIN": " /x "}, " /x "),
        # "blank" is ASCII whitespace only, the same set in the TypeScript helper
        ({"FASTASSERT_BIN": "\t\n\r\f\v "}, "fastassert"),
        ({"FASTASSERT_BIN": "\ufeff"}, "\ufeff"),
        ({"FASTASSERT_BIN": "\x85"}, "\x85"),
        ({"FASTASSERT_BIN": "\x1f"}, "\x1f"),
    ],
)
def test_resolve_binary(env: dict[str, str], want: str) -> None:
    assert resolve_binary(env) == want
