# Releasing Data Studio

## One-time setup

1. **Repository details** are set in `package.json` (`kevalgangani/dbviewer`); the packager turns README links
   into full GitHub URLs for the Marketplace page.
2. **Marketplace publisher.** Done: publisher `KevalGangani`
   (<https://marketplace.visualstudio.com/manage/publishers/KevalGangani>), set as `"publisher"` in `package.json`.
   The extension id is `KevalGangani.data-studio`.
3. **Icon.** Done: `media/icon.png` (256×256, rendered from `media/icon.svg`) is set as `"icon"` in `package.json`.
   To change it, edit `media/icon.svg` and re-render the PNG at 256×256.
4. **Marketplace token.** Create an Azure DevOps personal access token with the *Marketplace → Manage* scope.
   In GitHub: Settings → Environments → new environment **marketplace** → add secret **VSCE_PAT**.
   Optionally add required reviewers there so every Marketplace publish waits for approval.
   Check the token any time (after creating or renewing it) with **Actions → Verify Marketplace token →
   Run workflow**; it only runs `vsce verify-pat` and publishes nothing.
5. **Turn on Marketplace publishing.** Settings → Secrets and variables → Actions → Variables → add
   **PUBLISH_MARKETPLACE** = `true` (a *variable*, not a secret). Without it, releases still go to GitHub
   Releases.
6. **Protect `main`.** Require pull requests and the CI checks (`Typecheck, unit tests, package`,
   `Integration tests`, `VS Code e2e (stable)`, `VS Code e2e (1.146.0)`) before merging.

## Every release

1. Move the **Unreleased** entries in `CHANGELOG.md` under a new `## [x.y.z] - YYYY-MM-DD` heading.
2. Bump the version without creating a tag yet: `pnpm version x.y.z --no-git-tag-version`.
3. Commit (`chore: release x.y.z`) on a branch, open a pull request, and merge it once CI passes (`main` accepts changes only through pull requests).
4. Tag and push: `git tag vx.y.z && git push origin vx.y.z`.

The **Release** workflow then:

- checks that the tag matches `package.json` and that `CHANGELOG.md` has a section for the version,
- runs the full CI (typecheck, unit, integration, e2e on the newest and oldest supported VS Code),
- builds the `.vsix` and creates a GitHub Release with the changelog section as notes,
- publishes that same `.vsix` to the Marketplace when `PUBLISH_MARKETPLACE` is `true`.

Versions with a suffix, like `0.2.0-beta.1`, become a pre-release on GitHub only; the Marketplace accepts just
`major.minor.patch`, so they are not published there.
