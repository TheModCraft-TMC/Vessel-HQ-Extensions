# Environment summary with Go service

This extension packages the native environment summary page and a Go executable
for Linux AMD64 and ARM64. The Go service reads environment metadata using the
package-bound Vessel SDK. Uploading the package leaves the executable inactive.

Build both targets with the Go version in `backend-src/go.mod` and the pinned
Vessel checkout described in the [repository guide](../../README.md).

```sh
node scripts/builder.mjs pack extensions/environment-summary-service /tmp/environment-summary-service.vesselhq
```

The builder compiles the executables and records the resulting package digest
in the staged manifest. Review the declared environment scope before granting
access. The native UI displays the environment ID independently of the service.
