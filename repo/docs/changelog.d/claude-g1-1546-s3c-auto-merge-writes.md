### Changed

- One auto-merge answer now covers task pull requests, merge trains and Dependabot. Yes sets task auto-merge after the gates, merge trains on and Dependabot patch and minor updates on; no sets all three off. Setup step 3 asks it that way, and the settings table shows the Dependabot part next to auto-merge.
- Turning auto-merge on or off later prepares one pull request that sets all three and changes nothing else in the programme file. Major updates, early 0.x updates and GitHub Actions updates still wait for you, with one comment saying why.
- A programme file whose auto-merge answer does not reach Dependabot yet shows that in `toolkit governance`, and the programme file update offer adds the matching Dependabot setting. A setting the file leaves out counts as its default (merge trains on, Dependabot auto-merge off, GitHub Actions updates kept for you), so a file already in step is never offered a change.
