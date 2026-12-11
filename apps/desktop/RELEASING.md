# Yunyan desktop releases

This is an independent adaptation of Kimi Code, not an official Moonshot AI distribution. Releases originate on GitHub and are mirrored to GitCode for client updates; no dedicated update server is required.

## Setup

This workflow does not require an Apple developer certificate, notarization credentials, or a Windows signing service. macOS uses a local ad-hoc signature; Windows installers are unsigned. These do not provide a verified publisher identity, and first installation may be blocked or require confirmation by the operating system. On macOS, review the app in System Settings → Privacy & Security; managed computers may prohibit installation.

GitCode mirroring requires only the repository's `GITCODE_TOKEN` secret. The app never receives this token.

## Publish

1. Increase the stable version in `apps/desktop/package.json`. The `v<version>` tag must not already exist.
2. Commit and push validated code. The workflow must be present on the default branch before it can be dispatched from Actions.
3. Run **Yunyan desktop release** against the intended branch and enter Chinese and English release notes. Select `build-only` to build and verify artifacts without creating a Release.
4. The workflow builds ad-hoc signed Apple Silicon and Intel DMG/ZIP installers plus an unsigned Windows x64 NSIS EXE. It checks macOS bundle integrity, Windows executable presence and Bash runtime, bundles corresponding Bash sources, merges `latest-mac.yml`, and creates a draft Release including Windows `latest.yml` and all installers unless `build-only` was selected.
5. Review the draft, source commit, and installers. Test installation and upgrading from an older version on a test machine, then publish the Release as Latest. Drafts are not offered as updates.

Installers use the name **Yunyan Work** and bundle identifier `com.yunyan.work.desktop`, separate from the official Kimi Code application. Development and packaged apps may use different Electron configuration directories; this workflow does not migrate development data.

## Update behavior

Packaged clients use the built-in GitCode mirror without a source selector or user configuration. macOS reads `latest-mac.yml`; Windows reads `latest.yml`. Clicking **Update** downloads inside the app and shows progress. Once the download is verified, the button becomes **Restart to update**. Only clicking that button installs and reopens the app. Automatic downloads and installation on ordinary quit are disabled, including previously saved preferences. Windows uses the NSIS installer; macOS verifies the ZIP checksum, bundle identifier, version, architecture and ad-hoc signature before handing off to an installer that waits for the app to exit. The Mac app must be in a writable folder, outside a mounted disk image or App Translocation.

The Mac installer stages the replacement beside the app on the same filesystem. It retains the old app in a private `.yunyan-update-*` directory, restores it if replacement fails, and records errors in `install.log` there. The next launch displays a persisted installation error. Backups are retained and consume disk space; they are not deleted automatically. Ad-hoc signing checks bundle integrity but does not authenticate the publisher. Release authenticity still depends on HTTPS and control of the GitCode repository; Apple Developer ID signing and notarization are not part of this workflow.

Release notes come from `changelog.zh.md` and `changelog.en.md` on the same source and version tag. Each stable release also uploads `release-history.json`, built by `scripts/build-yunyan-release-history.mjs` from every published stable release (required when mirroring to GitCode); the client shows every version after the installed one up to the target, newest first, and falls back to single-version notes when the target has no history file. Updates no longer use GitHub downloads, the upstream CDN, or KAP's `update_channel` setting. Stable and Canary installations stay on their respective channels and cannot downgrade. Development and Preview builds do not check for updates.

This workflow publishes macOS Apple Silicon, macOS Intel, and Windows x64 stable releases. Linux, Windows ARM64, and Canary packages are not integrated here. Missing metadata and connection failures are reported as check errors, without switching sources or claiming the app is up to date. Checks may fail before the first published installer exists.

## GitCode mirror

The public download repository is the [GitCode mirror](https://gitcode.com/m0_66925868/yunyan-kimi-code). GitCode source synchronization does not copy Release attachments. **Yunyan GitCode mirror** synchronizes published stable macOS and Windows releases.

1. Create a GitCode access token with Git push, Release management, and attachment upload permissions for the target repository. This repository uses a non-expiring token scoped to the mirror repository, as selected by the maintainer. Store it as the GitHub repository Actions secret `GITCODE_TOKEN`. Never embed it in source, clients, or download URLs.
2. Put the mirror workflow on the GitHub default branch (`yunyan/dev` for this project). After configuration, dispatch it with `verify-only` checked and no tag to check the public repository API, Release listing, and Git push authentication without uploading files or publishing a release. A stable tag is required when this option is unchecked. Publishing a stable Release manually triggers it; alternatively, dispatch **Yunyan GitCode mirror** with `v<version>`. A Release published by another workflow using `GITHUB_TOKEN` does not trigger this workflow; dispatch it manually in that case.
3. The workflow verifies GitHub SHA-256 asset digests, the update manifest version, both macOS architectures' DMG/ZIP files, the Windows x64 EXE, corresponding Bash sources, and SHA-512 checksums. It pushes the release commit to GitCode `main` and the original version tag without force-pushing.
4. It uploads unchanged attachments and verifies full anonymous downloads before replacing `latest-mac.yml` and `latest.yml` under the fixed `desktop-updates` tag, then marks the version Latest. Installer URLs in the channel manifest point to GitCode version tags; checksums remain unchanged.

The fixed update directory is `https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/download/desktop-updates/`. GitCode does not provide GitHub's `releases/latest/download` file route.

Each attachment upload and anonymous download verification may take up to 30 minutes per attempt; download verification retries network errors and timeouts up to 3 attempts, fails immediately on content or digest mismatches, and the whole mirror job may run for up to 4 hours. Missing credentials, missing or corrupt files, mismatched source commits, and version rollback fail explicitly. Existing version attachments are never overwritten. After fixing a failure, manually rerun the workflow; existing attachments must still pass full download verification. Replacing a same-name channel attachment requires deleting it first, so replacement is not atomic. A failure during this step can temporarily leave the channel unavailable until a successful rerun. For every release, separately verify uploads, anonymous downloads, and update checks from the packaged client. Offline tests and redirected acceptance runs do not replace real GitCode requests.

To diagnose transfer speed, enter a published stable tag and select `transfer-check`, without `verify-only`. The workflow downloads and validates GitHub assets, temporarily uploads the largest installer or source archive under `desktop-updates` using the production upload path, verifies its full anonymous download by SHA-256 and size, then removes the temporary attachment. It does not push source, replace update manifests, or change release status. Upload and download verification log their start, duration, and errors separately, with an elapsed-time message every 30 seconds; these messages are not byte-progress measurements. Failed transfers still attempt to clean up their test attachment. After cancellation, inspect and remove the matching `transfer-check-<run-id>-<attempt>-...` attachment.

To distinguish client behavior from network throughput, select `diagnose-transfer` instead of either other check mode. On the same Ubuntu runner it compares Node fetch and preinstalled curl using temporary 1 MiB and 16 MiB samples, with a 120-second upload limit per sample, full download verification, and cleanup. Node reports client-written bytes, body completion, and response status; curl reports upload size, speed, and connection timings. Client-written bytes do not establish remote persistence. Signed URLs and upload credentials are omitted from logs. Any failed sample fails the diagnostic; production upload behavior and update metadata are unchanged.

## v1.6.1 release verification (2026-12-09)

Release commit: `5f6c002c3163aa3fe8e23b7c5fb6560cebe11ae7`. The [GitHub Release](https://github.com/dptdptdpt1/yunyan-kimi-code/releases/tag/v1.6.1) and [GitCode Release](https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/v1.6.1) are published.

- [Build and upgrade acceptance](https://github.com/dptdptdpt1/yunyan-kimi-code/actions/runs/48232468414): real macOS arm64, macOS x64, and Windows x64 packages upgraded from 1.6.0 to 1.6.1. Download, button transition, application replacement, automatic restart, and startup completion passed. Theme, onboarding state, and a test marker survived in the same data directory. Full migration of real user history was not tested.
- Those upgrade tests redirected production GitCode requests to staged, unchanged release files. They establish installer behavior, not successful requests to the real GitCode service.
- [Mirror verification and publication](https://github.com/dptdptdpt1/yunyan-kimi-code/actions/runs/48240961031): all 15 attachments passed full anonymous download, digest, and size checks; both channel manifests point to 1.6.1. All three installers also passed independent full local download verification.
- GitCode Pull mirror initialized the source repository and was then disabled. Subsequent source pushes use the workflow. Large uploads from the GitHub runner were too slow during this release; after cancellation, the missing files were uploaded locally, then verified and published by the workflow. **Unattended large-file uploads remain unverified; future releases may still require manual intervention.**
- After publication, update checks in the shipped 1.6.1 client failed: the updater appended `?noCache=…` to channel URLs, which GitCode returned as 404. The same URLs without query parameters returned 200 for both Mac and Windows. The source fix uses query-free requests with `Cache-Control: no-cache` and `Pragma: no-cache` headers. **Published 1.6.1 installers still contain this defect. A source fix does not repair installed apps; a corrected release must be published and installed manually.** Future acceptance must include update checks against the actual download service without redirection. The source fix passed real Electron update checks on a Mac, selecting both platform manifests and correctly reporting 1.6.1 as current. Corrected packages and a native Windows run were not revalidated at that point; see the v1.6.2 results below.

Installer SHA-256 checksums:

| Installer | SHA-256 |
| --- | --- |
| [Mac Apple Silicon](https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/download/v1.6.1/YunyanWork-1.6.1-mac-arm64.dmg) | `144ba9f7d13bbc5f4cdb5f0d9edcd5e7947451bd0d68736e2e2d4d5c4fc19e3d` |
| [Mac Intel](https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/download/v1.6.1/YunyanWork-1.6.1-mac-x64.dmg) | `412634d8c2122d966360add4cfa567089c412b36c123febebb179a8e38e270a7` |
| [Windows x64](https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/download/v1.6.1/YunyanWork-1.6.1-win-x64.exe) | `97f88198b284460461c6c4d795efb9f48d684704ab340a8c9fa561509f63e29e` |

Workflow artifacts contain acceptance reports, application logs, and screenshots from three stages, but expire. Release maintainers should retain downloaded copies. Do not commit raw user logs or credentials to the public repository.

## v1.6.2 corrected-release verification (2026-12-09)

Release commit: `5db7b3cde3834da40c2e3250dc96bc0f3d813f02`. The [GitHub Release](https://github.com/dptdptdpt1/yunyan-kimi-code/releases/tag/v1.6.2) and [GitCode Release](https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/v1.6.2) are published. **Users on 1.6.1 must download and install the matching package once to repair update checks. Subsequent versions continue to use in-app download and Restart to update.**

- [Build and upgrade acceptance](https://github.com/dptdptdpt1/yunyan-kimi-code/actions/runs/48244985802): macOS arm64, macOS x64, and Windows x64 passed actual packaged upgrades from 1.6.1 to 1.6.2, covering download, button transition, installation, automatic restart, startup completion, and preservation of theme, onboarding state, and a test marker in the same data directory. Full migration of real user history was not tested.
- Upgrade downloads used staged, unchanged release files. After upgrading, a new process on each platform checked the real GitCode channel without request redirection. All three reported `latest`, with no `noCache` query parameter. The channel still offered 1.6.1 during this check; this verifies actual network access and that the updated client does not downgrade.
- [Mirror verification and publication, attempt 2](https://github.com/dptdptdpt1/yunyan-kimi-code/actions/runs/48246506189/attempts/2): all 15 assets passed full anonymous download, digest, and size verification before both channel manifests switched to 1.6.2 and the release became Latest. Verification and publication took approximately 119 seconds. All three installers subsequently passed independent full anonymous download verification on the maintainer machine, matching SHA-256 and size.
- The first automatic attempt synchronized source, tag, and small files. Its large-file phase was manually cancelled after approximately 6.5 minutes, before upload success or a timeout was established. Large files were then uploaded locally before the successful verification. This release result alone does not establish unattended large-file upload. The production workflow continues to synchronize directly from GitHub to GitCode.
- [Large-file direct-transfer acceptance (before fix)](https://github.com/dptdptdpt1/yunyan-kimi-code/actions/runs/48249901946): the GitHub Ubuntu runner used the production upload path for the original 317,843,968-byte source archive (about 303 MiB). Upload failed with `TimeoutError` after 1200.0 seconds, before download verification began. Afterwards, no test attachment remained and both client manifests still offered 1.6.2.
- [Client comparison diagnosis and TCP BBR fix](https://github.com/dptdptdpt1/yunyan-kimi-code/actions/runs/48254156195): under default CUBIC congestion control, both Node and curl timed out at 120s on a 16 MiB sample (~45–100 KB/s), confirming TCP CUBIC collapse on the high-RTT (~220 ms) cross-border link. After enabling `fq` + `bbr` in the mirror workflow, the [BBR re-test](https://github.com/dptdptdpt1/yunyan-kimi-code/actions/runs/48255772581) completed 16 MiB uploads in 6.1s (Node) and 7.2s (curl).
- [Large-file direct-transfer acceptance (with TCP BBR)](https://github.com/dptdptdpt1/yunyan-kimi-code/actions/runs/48256680251/attempts/2): the 317,843,968-byte (~303 MiB) `Windows-Bash-Sources.tar` uploaded in **28.8s** (~11.0 MB/s), passed full anonymous SHA-256 download verification in **36.2s**, and automatically cleaned up the temporary attachment. Unattended GitHub-to-GitCode large-file direct transfer is verified.

Installer SHA-256 checksums:

| Installer | SHA-256 |
| --- | --- |
| [Mac Apple Silicon](https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/download/v1.6.2/YunyanWork-1.6.2-mac-arm64.dmg) | `1163419c5c25898a86cd48538254ace7a15c742768bea6d1e60b81987d817926` |
| [Mac Intel](https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/download/v1.6.2/YunyanWork-1.6.2-mac-x64.dmg) | `2fe094850a86750983722cb79d53ce923644b25e9a0eb21d3f800fe19a766eb3` |
| [Windows x64](https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/download/v1.6.2/YunyanWork-1.6.2-win-x64.exe) | `0fab5faa78516a00cf5e31003bcd8cc4306ac40627cfc883ad653abaa3075ba8` |

## Resource provenance

Retain the upstream MIT copyright notice. Imported board assets are recorded in `src/renderer/yunyan/presets/sources.json` and originate from the Kimi application. The Kimi Code MIT license alone does not establish their redistribution rights; verify permission before distributing installers containing those assets.
