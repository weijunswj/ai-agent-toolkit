### Fixed

- **Harmless Bash lines that Toolkit's folder check refused now run:** a list with named or numbered keys (`declare -A H=([a]=1); git show "${H[a]}"`), a `sed` or `awk` pattern that holds `..`, and a chain such as `cd /tmp && git clone ... && cd r && npm ci && cd ..`, where `&&` stops the line if a move fails.
- **Four odd kinds of line are now refused:** a copy into `.` or `..`, or from `$(pwd)`, that brings a link the line then uses; a name that `ls`, `grep -l` or `read` finds by a wildcard and that was taken for a plain one; off Windows, a step up out of a folder in the root that is not named plainly, or out of a link one level down (`/var/run/..`); and a move, outside quotes, to a value that may not be set by then (`false && D=sub; cd $D`).
