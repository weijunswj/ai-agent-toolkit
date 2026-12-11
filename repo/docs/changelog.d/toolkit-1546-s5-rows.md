### Fixed

- **A refused sign-in is tested the way GitHub sends it:** a new test fixture records GitHub's real refusal of a governance App token that asks for a permission the installation has not accepted. The test builds the sweep's refresh step input from the workflow's own lines, so a run sees a failed mint, no token and no App name, and the sweep still fails with the sign-in message. Wiring the step to a value that hides the failure now fails the test.
- **Test notes sit by their tests:** a note in the programme state tests is back above the test it describes.
