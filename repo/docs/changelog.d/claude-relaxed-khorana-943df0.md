### Fixed

- **A broken merge check lets fewer branch writes through:** when Toolkit's merge check cannot load, the hooks' own short check now also refuses a GitHub call that moves a branch through GraphQL, or whose branch or path is filled in from a variable, on any line of the command. The merge check itself always refused both.
- **Other programs may have an `api` command:** a script such as `node server.js api -X PUT "$URL"` beside a merge is no longer refused as GitHub's command-line tool under another name. A folder named `repos` no longer makes it look like one either. A copy of that tool under another name is still refused when anything in the command points at GitHub.
- **A merge train's member must be a pull request:** a train that names an issue as a member now waits for the owner. Before, a comment on that issue could count as the member's review.
