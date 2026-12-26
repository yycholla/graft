# Graft native benchmarks

From the workspace root with Blood 0.0.22 and the locked packages installed, run

```sh
blood bench apps/gbench --save graft-baseline
# After changing the implementation, on the same machine
blood bench apps/gbench --compare graft-baseline
```

The two preparation benchmarks bind the same 64 aliases against one schema. The persisted case installs the document before the timed loop. Both include request planning and neither calls a resolver. The list benchmark binds 32 strings from an existing JSON object. Compare the same workload across revisions and keep the machine, compiler and flags fixed.

The native test in [typed_tests.blood](../../pkg/graft/typed_tests.blood) compares allocation calls and buffer copies against an owned lookup in the same process. Run `blood run gdev.main -- core` to include it. Timing differences are diagnostic and do not determine CI success.

Run `tools/check-unmapped.sh` to verify the compiler refuses to generate a resolver that exposes an internal error without a public mapping.
