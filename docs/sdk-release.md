# SDK Release Runbook

The TypeScript and Python SDKs share one package version and one release tag.
Registry versions are immutable; never reuse a published version for different
bytes.

## Current release

| Field | Value |
| --- | --- |
| SDK version | `0.2.0` |
| Release tag | `sdk-v0.2.0` |
| Source commit | `077e26f3a865cfdeb3cd0335d9cc68f4e7fb2b61` |
| Telemetry contract | `0.1` |
| Recovery workflow | [46390070939](https://github.com/DraskyChen/Runprism/actions/runs/46390070939) |
| GitHub Release | [sdk-v0.2.0](https://github.com/DraskyChen/Runprism/releases/tag/sdk-v0.2.0) |
| npm canonical | [runprism-otel-sdk](https://www.npmjs.com/package/runprism-otel-sdk) |
| npm legacy | [agent-ops-otel-sdk](https://www.npmjs.com/package/agent-ops-otel-sdk) |
| PyPI canonical | [runprism-otel-sdk](https://pypi.org/project/runprism-otel-sdk/0.2.0/) |
| PyPI legacy | [agent-ops-otel-sdk](https://pypi.org/project/agent-ops-otel-sdk/0.2.0/) |

The `0.2.0` release passed:

- quality and integration gates;
- Node.js 20 installation and Trace smoke;
- Python 3.11, 3.12, and 3.13 installation and Trace smoke;
- npm publication for both package names;
- PyPI publication through OIDC Trusted Publishing;
- GitHub Release creation with npm, wheel, sdist, and SHA-256 files.

The original tag run failed after npm publication because one PyPI OIDC token
cannot upload two projects. The tag was not moved. A workflow fix separated the
PyPI projects, and the protected recovery run completed the missing uploads.

## Package identity

The canonical npm and PyPI distributions use the same name:

```bash
npm install runprism-otel-sdk@0.2.0
pip install runprism-otel-sdk==0.2.0
```

The Python import name is:

```python
import runprism
```

The `0.2.0` release also publishes the legacy npm and PyPI names as
re-export-only compatibility packages:

```bash
npm install agent-ops-otel-sdk@0.2.0
pip install agent-ops-otel-sdk==0.2.0
```

They preserve `agent-ops-otel-sdk` imports and the `agent_ops` Python module
for the migration window. The TypeScript package is ESM-only.

## Compatibility

| Runtime | Supported | Tested in v0.2.0 |
| --- | --- | --- |
| Node.js | `>=20` | Node.js 20 and 24 |
| Python | `>=3.11` | Python 3.11, 3.12, and 3.13 |
| Browser | Not supported | Not tested or packaged |
| CommonJS | Not supported | ESM package only |
| Runprism telemetry contract | Major version `0` | `0.1` |

## Published artifacts

GitHub Release assets are the canonical fallback when a registry is
unavailable:

| Artifact | SHA-256 |
| --- | --- |
| `runprism-otel-sdk-0.2.0.tgz` | `69159de0e46f859be08bbe5e96d6ff3483c25d1b5621341a04a2a8fe219ccd87` |
| `agent-ops-otel-sdk-0.2.0.tgz` | `7ac6f74315ac6ec817de8a0785e962e2ced35fd4d6e3978f5e0028de887aa9d2` |
| `runprism_otel_sdk-0.2.0-py3-none-any.whl` | `20bbb791daf95b605a1ea7bfc7d065b34fc9b89f80fb3e6a028e601932adaa4c` |
| `runprism_otel_sdk-0.2.0.tar.gz` | `120df6ab04c29b0c5e2db5bf5732accd07541c593c1fa77743de772718c74ab8` |
| `agent_ops_otel_sdk-0.2.0-py3-none-any.whl` | `f86a19fbdfd86ba69c368ac7719fead736396228c5908770380b139319bc0f5b` |
| `agent_ops_otel_sdk-0.2.0.tar.gz` | `17379dc003dfa25c7d96d0c8d394ccb31876419a1a31b601203133124c3b77e4` |

The legacy npm package was published by GitHub Actions with SLSA provenance:

```text
https://registry.npmjs.org/-/npm/v1/attestations/agent-ops-otel-sdk@0.2.0
```

The canonical npm package was bootstrapped locally with web 2FA before its
Trusted Publisher was configured, so `runprism-otel-sdk@0.2.0` does not have a
provenance attestation. Verify its registry integrity or the checksum above.
The next canonical npm version published through OIDC is expected to include
SLSA provenance.

## Bootstrap history

Trusted Publishing can only be configured after a registry project exists. The
legacy `agent-ops-otel-sdk` package was initialized before its stable release
with:

- `0.0.0-stage`, created while reserving the package name;
- `0.1.0-rc.0`, the first installable bootstrap version.

These versions are retained for registry history and are not supported release
targets. Consumers should explicitly use `0.1.0` or a later stable version.

The one-time bootstrap used a granular npm token because publishing did not
work until device 2FA was enabled. Credentials are never stored in this
repository. The canonical npm `0.2.0` used a one-time local web-2FA bootstrap.
The canonical PyPI project used a pending Trusted Publisher, so no API token was
needed.

## Trusted publishing setup

The following GitHub and registry settings are active:

- `sdk-release` GitHub environment;
- environment restricted to `sdk-v*` tags;
- required human reviewer before publication;
- npm Trusted Publisher for `runprism-otel-sdk` under `DraskyChen/Runprism`
  (pending validation by the next canonical npm publication);
- active npm Trusted Publisher for the legacy `agent-ops-otel-sdk`;
- workflow `publish-sdk.yml`;
- environment `sdk-release`;
- npm direct publish permission;
- active PyPI Trusted Publisher for both package names with the same repository,
  workflow, and environment;
- device 2FA enabled for the npm account.

Registry tokens must not be committed to the repository or added to the
workflow.

The canonical npm Trusted Publisher cannot be validated by `0.2.0` because that
version is already public. It must be validated by the next OIDC-published npm
version or recreated when that release is prepared.

## Dry run

Run the publish workflow manually from `main`:

```bash
gh workflow run publish-sdk.yml --repo DraskyChen/Runprism --ref main
```

A manual run stops after verification. It validates synchronized versions,
builds all artifacts, installs the actual outputs in clean environments, runs
success and failure content-capture paths, and uploads the artifact bundle.

If a registry job fails after a release tag has been created, do not move or
reuse the tag. Merge the workflow fix to `main`, then dispatch the fixed
workflow against the existing tag:

```bash
gh workflow run publish-sdk.yml \
  --repo DraskyChen/Runprism \
  --ref main \
  -f publish=true \
  -f release_tag=sdk-vX.Y.Z
```

The protected `sdk-release` environment approval still applies. Registry
uploads use `skip-existing`, so packages already published by the failed run
are retained while missing artifacts are retried.

## Release procedure

1. Complete the registry bootstrap and permissions listed above for any new
   package name.
2. Update the SDK version in `packages/sdk-typescript/package.json` and
   `packages/sdk-python/src/runprism/_version.py` and the compatibility
   package manifests.
3. Run `pnpm sdk:check` and `pnpm sdk:verify`.
4. Commit to a `codex/*` branch, push, and open a pull request.
5. Wait for all required branch checks to pass and merge through the protected
   `main` branch.
6. Run the manual publish workflow as a dry run.
7. Create an annotated tag whose version matches both package manifests:

   ```bash
   git tag -a sdk-vX.Y.Z -m "Runprism SDK vX.Y.Z"
   git push origin sdk-vX.Y.Z
   ```

8. Approve the `sdk-release` environment deployment.
9. Verify npm, PyPI, provenance, GitHub Release assets, and clean installs.

## Post-publish verification

Run these checks from a clean directory:

```bash
mkdir -p /tmp/runprism-sdk-release-check
cd /tmp/runprism-sdk-release-check
npm init -y
npm install runprism-otel-sdk@0.2.0
node --input-type=module \
  -e "import { SDK_VERSION } from 'runprism-otel-sdk'; console.log(SDK_VERSION)"

python -m venv .venv
.venv/bin/pip install runprism-otel-sdk==0.2.0
.venv/bin/python -c "import runprism; print(runprism.__version__)"

npm install agent-ops-otel-sdk@0.2.0
node --input-type=module \
  -e "import { SDK_VERSION } from 'agent-ops-otel-sdk'; console.log(SDK_VERSION)"

.venv/bin/pip install agent-ops-otel-sdk==0.2.0
.venv/bin/python -c "import agent_ops; print(agent_ops.__version__)"
```

Check registry metadata:

```bash
npm view runprism-otel-sdk@0.2.0 \
  version license repository.url dist.integrity
npm view agent-ops-otel-sdk@0.2.0 \
  version license repository.url dist.integrity dist.attestations.url
curl -fsSL https://pypi.org/pypi/runprism-otel-sdk/0.2.0/json
gh release view sdk-v0.2.0 --repo DraskyChen/Runprism
```

Registry propagation can lag the successful workflow log. If npm returns 404
immediately, check the write-region packument before republishing:

```bash
curl -fsSL 'https://registry.npmjs.org/runprism-otel-sdk?write=true'
```

## Failure handling

- Never overwrite or move a release tag.
- Never publish different bytes under an existing registry version.
- If one registry succeeds and the other fails, use the protected manual retry
  path described above without moving the tag.
- If any artifact must change, publish a new patch version and tag.
- If registry propagation remains inconsistent, stop and inspect the registry
  before creating another version.

## Package naming

PyPI rejects names that differ from existing projects only by punctuation or
normalization. Before choosing a new name, verify all of:

```bash
npm view NEW_NAME version
curl -fsSL "https://pypi.org/pypi/NEW_NAME/json"
```

Do not assume hyphens make a name distinct. Registry bytes and version
identities are immutable, so the `runprism-otel-sdk` name must be verified
before every new package launch.
