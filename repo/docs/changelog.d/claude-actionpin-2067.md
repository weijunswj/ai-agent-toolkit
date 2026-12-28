Title: Action updates reach Toolkit's own templates

### Changed

- **An update of a GitHub action changes the workflow and its template together:** Dependabot now reads the folders that hold Toolkit's workflow templates as well as the workflows, so its pull requests no longer wait for somebody to change the template by hand. The copies other repositories get take the checkout version from the template itself.
- **The token action is at 3.5.0:** the sweep workflow, its template and the shard timings workflow use `actions/create-github-app-token` 3.5.0. A repository that has the sweep copy keeps running its own until its next Toolkit files refresh, which brings the new version in a pull request there.
