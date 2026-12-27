Title: updates and clean-ups that keep your files

### Fixed

- **An update never writes over a file that Git ignores:** when a newer Toolkit brings a file of the same name as one of yours that Git ignores, setup's update of your own clone, setup's update of its managed copy and the session start's update now stop and name the file. Before, your file was silently replaced. Move it aside and run the same step again.
- **The test timing refresh takes away only its own files:** its clean-up now keeps the temporary folder, and says why, when somebody made a repository inside it, made a commit there and went back, or put a file there after the last look, a file that Git ignores included.
- **The test timing refresh gives Git's own reason in every language:** on a computer whose Git speaks another language, it said that Git gave no reason.
