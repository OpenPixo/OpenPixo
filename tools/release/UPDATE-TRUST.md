# Windows update trust

## Existing Windows release format

Stable and Beta use the published HTTPS feed and SHA-256 checksums. Windows
installers without Authenticode require `--allow-unsigned` for both
`openpixo publish` and `openpixo site-manifest`. Both commands check the actual
installer against the declared signing state. A broken or unverifiable
embedded signature fails the check. An unsigned build records
`platforms.win.signed: false` and `signed: false` on the site. Windows may
display an unknown publisher warning.

The updater accepts the existing format only when no public verification
keys are pinned and no feed signature is present. It restricts downloads to
the channel feed and immutable release URLs, refuses redirects, records
versions and hashes across restarts and verifies bytes again before use.
These hashes detect changes to an accepted artifact. They cannot authenticate
a new release if its original feed and download host are both compromised.
Compare the release digests independently before distributing a build.
Withdrawal never installs a lower version. Issue a higher version to repair an
already updated installation.

## Optional signed feed and key rotation

1. Add reviewed **public** Ed25519 verification keys to `UPDATE_TRUST_ROOTS`
   in `@openpixo/release` as base64 SPKI DER. Once a key is pinned, a missing
   or invalid metadata signature blocks publication and activation.
   Rebuild the package and the installer. Keep the private signing material
   outside the source tree, build cache and release artifacts.
2. For Authenticode builds, set `PIXO_WIN_SIGN_PUBLISHER` to the exact certificate subject.
   In the trusted metadata signing environment set
   `PIXO_UPDATE_SIGNING_KEY_FILE` to an access-controlled Ed25519 private key
   file. Run `tools-release openpixo metadata` against the verified artifacts.
   A local metadata draft without a signature cannot be published.
3. For the first migration from a client lacking these pins, distribute the
   separately verified signed installer through the official download page.
   Verify the publisher and installer hash independently. An old client
   cannot authenticate the transition from feed contents alone.
4. For rotation, ship the current and next public keys in a bridge release
   signed with the current key. After migration, sign with the next key and
   retire the old key in a subsequent build. Clients missing the bridge need
   the signed installer. For a compromised key, stop distribution, revoke it
   in source and distribute a replacement installer through an independently
   authenticated channel.

## Signed feed maintenance

The signed message uses `updateSigningBytes` in `@openpixo/release`. It
binds channel, release version, artifacts, all controls, issue time and a
30-day expiry. A client persists the latest accepted signature time outside
the download cache. A withdrawal needs a fresh signature over a previously
authenticated release. It cannot downgrade an installed version.

Renew before expiry by applying `set-min-version` with the existing app
minimum, messages and URL or with `--clear` if no app minimum exists. Verify
the proposed controls before executing. The launcher floor remains intact.
Use the same release authorization and storage compare-and-swap checks for
renewals. Expiration blocks new activation and leaves the running app usable.
If the original key is unavailable, use the installer recovery procedure.

Validate interruption, upgrade, downgrade refusal, channel coexistence and
uninstall on disposable Windows systems. Fixture signatures only exercise
the protocol. Keep release and test keys separate.
