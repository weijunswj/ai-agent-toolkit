### Fixed

- **The merge hold and the closing check read shell text alike:** both take every reading of a command from one shared reader. An issue close printed into a shell (`echo '...' | sh`), run by `watch`, or behind an odd quote, a comment mark in `${x%% #*}` or an escaped letter is now refused as a session launch in the same place already was.
- **Two hidden forms no longer pass the merge hold:** a launch after an escaped quote in `$'...'`, and an API merge in a value's default whose path starts with a variable.
- **An odd quote no longer hides a launch or a close:** a `!` before a line or paragraph separator, and a program whose name looks like a cmdlet (`Ssh-Keygen`), no longer make Toolkit take the text behind them for plain text. Cmdlets still do.
- **More shells that run a document or a string are seen:** a shell started by a shell, by `env -S` or behind a redirection, a here-string that names its input (`sh 0<<<"..."`), `iex -Command`, and what follows a document whose marker has the closing bracket glued on.
- **What the shell reader still misses is listed once, by kind,** in the Bridge doc.
