### Fixed

- The programme sweep's REVIEW_DUE finding no longer asks for a review of work that already merged. It stays quiet once the head the builder returned READY at belongs to a merged or closed pull request, or once the task has no open pull request left and that head is on no open pull request in the repository. A review verdict from an account that can write here now counts for that head even after the pull request's head moved on. It still fires for an open, unreviewed READY head, and the go-ahead and one-hour unbound rules are unchanged.
