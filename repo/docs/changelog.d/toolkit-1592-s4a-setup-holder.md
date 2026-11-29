### Changed

- Governance setup can create a repository's programme parent state without choosing a controller: `programme.cjs init-parent --apply --setup` writes it once, only when none exists, under the reserved holder `toolkit-setup`, so the cloud sweep can draw the parent. No session may use that name. The first `controller takeover` appoints a controller over it without a stop proof; a parent a controller holds keeps the full stop proof.
- The takeover's missing-state line now says to run toolkit governance in the repository to finish setup.
