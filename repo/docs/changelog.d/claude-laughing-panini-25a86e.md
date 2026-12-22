### Added

- **Gates already running finish on their old route:** when the stack registry moves a pin, it keeps the old one in a new `retired` list with an end time. Until then a gate whose brief names the old pin and that runs on it passes its route check and its stamp boards a merge train, while every new launch is held to the new pin.
- **Model check after a gate launch:** when the controller runs on another model than the gate's pin, the launch steps tell it to confirm with `get_session` that the gate got the pin's model, and to switch it with `set_session_model` if not.

### Changed

- **Claude gates run on Opus 5.6:** every `owner-claude` route (G0, G1, design challenge and G2) names `opus-5.6`; gates started on Opus 5.5 before this update finish on it until 5 January 2027.
- **G0 runs at xhigh on both stacks:** the `owner-claude` G0 runs on Opus 5.6 at xhigh and the `owner-gpt` G0 on `gpt-6.3-astra` (GPT-6.3 Astra) at xhigh. A G0 started from a controller at high is raised to xhigh after its READY-only first turn, as a G2 is.
- **Model ladder rechecked:** prices read from the Claude models overview on 22 December 2026, and Claude Code 2.1.353's `opus` and `sonnet` aliases still start the 5.5 models, so gates are started by their full model id.
