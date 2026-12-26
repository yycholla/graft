#!/usr/bin/env bash
# An internal error must never reach a generated field without a public mapping.
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp pkg/graft/*.blood "$tmp/"
cd "$tmp"
cat >unmapped_tests.blood <<'BLOOD'
namespace graft

@derive(Copy, Show)
priv enum InternalError { Private }

@derive(Query)
priv service UnsafeApi {
    fn secret() -> str fails { InternalError }
}

priv layer UnsafeApi.Live: UnsafeApi {
    fn secret() -> str fails { InternalError } { fail .Private }
}

test "unmapped failure" {
    provide { Unrestricted, UnsafeApi.Live, UnsafeApi.Routes } {
        let _ = UnsafeApi.schema()?.execute("{secret}", "{}")?
    }
}
BLOOD
if blood test unmapped_tests.blood --engine vm >result 2>&1; then
    echo "Unmapped resolver failure accepted" >&2
    exit 1
fi
grep -q 'Failure' result && grep -q 'InternalError' result || { cat result >&2; exit 1; }
