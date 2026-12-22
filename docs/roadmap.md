# Roadmap

v0.1.0: implement three workflows, automated tests, Docker AMD64 build, security review, real Grocy integration and mobile acceptance. Develop first, release only after approval. No scope expansion. Codex independently reviews implementation and tests all verified API contracts and unresolved edge cases.

## v0.2.0-rc.1 extension

See [RC implementation, verification, deployment and acceptance](v0.2.0-rc.1.md) for issues #8, #9 and #10. Existing v0.1.0 booking and security requirements continue to apply. This is a draft test candidate; household acceptance remains pending.

## v0.3.0 RC status

The test implementation for #11–#15 is delivered as immutable `0.3.0-rc.1` after successful CI and independent review. [Delivery, digest and limitations](v0.3.0.md). Productive TIMBERHOME acceptance remains outstanding; no official release or merge has been performed. The exclusive-writer operating contract is required before this version can be used.

## v1.0.0 – local milestone status (2026-12-22)

Parent [#68](https://github.com/TimberlAndRE-de/GrocyFlow/issues/68),
[accepted architecture](adr-personal-users.md). One public release after all
milestones, no intermediate release. TIMBERHOME remains unchanged on v0.6.0.

| Milestone                                                | Actual local status                                                                     |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| M1 #73 – identity and actor-bound commands               | locally accepted; existing issue workflow otherwise unchanged                           |
| M2 #74 – users and profiles                              | locally accepted; existing issue workflow otherwise unchanged                           |
| M3 #75 – household activity history                      | **finally accepted technically and optically by Owner; formally completed**             |
| M4 #76 – SMTP and notifications                          | [concrete technical plan submitted](v1.0.0-m4-plan.md), implementation approval pending |
| M5 #77 – #67/#52                                         | not implemented; separate approval pending                                              |
| M6 #78 – overall regression/recovery/release preparation | open; separate approval pending                                                         |

[M3 acceptance record](v1.0.0-m3-acceptance.md) verifies the local commit chain,
reports, test evidence and screenshots. No further M3 UX changes are required.
Closing #75 does not close #68 or approve a release.

Still open: remote CI/CodeQL/Trivy for the eventual source/images, physical
smartphone/camera and NAS/storage acceptance, remaining functional milestones,
complete multi-stack/migration/recovery/security regression and final release/
operational acceptance. Push/PR/merge/tag/image publication/deployment require
separate authorization. M4 is planning only; no source, migration, package,
secret configuration or external mail test has been added.
