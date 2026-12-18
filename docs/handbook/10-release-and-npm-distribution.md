# 10 — Release and npm distribution

## 1. Packages and version policy

The repository publishes two packages:

- @react-live-view/runtime
- @react-live-view/vite

The packages are configured as a fixed Changesets group. They should receive the same release version because the Vite integration depends on and is tested with the runtime package. Internal dependency updates are configured to follow the patch policy.

The current baseline version in the repository is 0.1.0. The package versions in package.json and their changelogs are the source of truth for the next release.

## 2. Feature PR and changeset

Every user-visible or package-published code change should include a Changesets entry unless the change is intentionally not part of a package release (for example, documentation-only repository work).

A changeset records:

- The affected package or packages.
- The change level: patch, minor or major.
- A concise consumer-facing description.

Choose the level by compatibility:

- **Patch:** backwards-compatible bug fix or internal correction with no new public capability.
- **Minor:** backwards-compatible public capability or behavior.
- **Major:** breaking public API, package behavior or compatibility change.

For a change spanning both packages, update both entries where appropriate. Since the packages are fixed together, the release tooling may coordinate their versions and internal dependency updates.

## 3. Version Packages PR

After a changeset-bearing PR is merged to main, the Changesets GitHub Action installs dependencies and creates or updates the automated Version Packages PR.

Review that PR as release code. Check:

- Both package versions.
- The generated CHANGELOG entries and descriptions.
- Internal runtime dependency version in the Vite package.
- Lockfile and package metadata.
- Any unexpected package that changes.
- That no feature changesets remain unintentionally unaccounted for.

Merging Version Packages commits the new package versions and generated changelogs to main. It does not, by itself, prove that npm publication has completed.

## 4. GitHub Release and publication trigger

The repository's publish workflow is triggered by a GitHub Release being published. It is configured to skip prereleases.

The workflow:

1. Checks out the release tag.
2. Sets up pnpm and Node 24.
3. Installs the pinned npm CLI version used by the workflow.
4. Installs dependencies with the lockfile frozen.
5. Removes the leading v from the GitHub release tag and verifies it matches both package.json versions.
6. Runs the repository's configured staging/publish command from each package directory.

The release tag must therefore have the form vX.Y.Z and the runtime and Vite package versions must both be X.Y.Z.

**Important operational verification:** the workflow checked into this baseline ends by invoking pnpm stage publish in each package directory. The workflow file does not show a separate explicit npm publish command. Before treating this as a proven end-to-end npm publication pipeline, the team must verify what that command does in the configured environment and confirm the npm trusted-publishing/OIDC configuration. Do not report a release as published merely because the GitHub Release exists or the staging job started. Verify both package versions on the npm registry and retain the workflow result.

## 5. Publication and package verification

After the publishing workflow succeeds, verify:

- Both package names exist at the expected version on npm.
- The version pair is aligned.
- Package tarballs contain the expected dist files, declarations, exports and license metadata.
- The Vite package resolves the matching runtime version.
- The published README and changelog are correct.
- A clean consumer project can install both packages and execute the getting-started example.
- The GitHub Release points to the exact commit whose package versions were verified.

Do not publish from a developer's local working tree as a substitute for the repository's release process unless the team explicitly adopts and documents a different release procedure.

## 6. Compatibility and rollout

The runtime and browser code exchange a versioned protocol. A package version and protocol version are different concepts: semver identifies package releases; protocolVersion identifies wire compatibility.

For a breaking protocol change, plan the server and browser assets as a compatible pair. Consider old cached browser assets, reverse-proxy caches, rolling deployments and browser tabs that remain open across a deployment.

A deployment may serve a new server and an old browser bundle temporarily. Incompatible protocol changes require an explicit rollout plan, not only a semver major bump.

## 7. Release checklist

- [ ] Feature PR includes the correct changeset (or explicitly documents why none is needed).
- [ ] CI is green.
- [ ] Version Packages PR reviewed.
- [ ] Both package versions and changelogs are correct.
- [ ] Version Packages PR merged.
- [ ] GitHub Release tag matches both package versions.
- [ ] Release is not accidentally marked prerelease.
- [ ] Publish workflow completed successfully.
- [ ] npm registry confirms both package versions.
- [ ] Consumer install smoke test passes.
- [ ] Release notes explain user-visible changes and compatibility requirements.
