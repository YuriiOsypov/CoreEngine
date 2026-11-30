# Changelog

Notable changes to CoreEngine. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

There is **no published release** and no long-term support line yet. Install and upgrade from the default branch (`main`) using [`docs/upgrading.md`](docs/upgrading.md) (pull → kernel migrate → rebuild). History from before this file is `git log` on `main`. When a version tag is published, its notes will be added below.

## [Unreleased]

### Added

- Contributor guide ([`CONTRIBUTING.md`](CONTRIBUTING.md)), code of conduct, pull request template, and this changelog.
- Regions upgrade backfill (`202611300006`): seed **Default** region, stamp legacy `NULL` `region_id` rows, assign home region to users lacking scope, grant `access_all_regions` to platform-admin users. See [`docs/upgrading.md`](docs/upgrading.md#regions-teams--multi-site-upgrade).
