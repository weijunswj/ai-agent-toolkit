### Fixed

- **Source-lock audit reads repository names the way source watch does:** a retired internal repository written as a github.com URL, an ssh address, with a `.git` suffix or with surrounding spaces is still refused as an active upstream, and those spellings of Toolkit's own repository, or a name source watch cannot read as a repository, can no longer pass as an outside upstream whose `skills/` files are copied exactly under `repo/contracts/third-party/`.
