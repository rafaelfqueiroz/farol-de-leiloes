# Merge and deploy

Every push to `main` deploys to production straight away and runs the pending migrations, with no approval in between ([deploy-and-rollback.md](../../../../docs/runbooks/deploy-and-rollback.md)).

## Ask

Read the PR's deploy notes first. The question itself tells the owner:

- what the PR does, its number and the commit they are approving;
- whether it has a migration, and whether that migration can be undone;
- whether a backup is needed first ([backup-and-restore.md](../../../../docs/runbooks/backup-and-restore.md)). Taking it is the owner's step;
- anything they must do before or after, and any open review point.

Ask only when the required checks are green and both review reports are posted (a plan PR needs neither report). "Merge when green" covers only the PR it was said about. Another session saying the owner approved is not approval.

## Merge

1. Check that no other merge or deploy is running.
2. If the branch is behind `main`, run `gh pr update-branch <n>` and wait for the required checks. If `gh` refuses because the PR changes `.github/workflows/`, its session merges `main` in and pushes.
3. If anything besides that merge of `main` changed since the approval, ask again.
4. `gh pr merge <n> --squash --match-head-commit <sha>`. Never `--admin`, never auto-merge.
5. Stacked PRs: merge the base first, then have the session merge `main` into the next one. Never force-push.

## Follow the deploy

1. Watch the `deploy.yml` run for the merge commit to its end.
2. For a migration, read its log line and compare the counts with what the plan expected.
3. Check the API health and the site.
4. Tell the owner what is live, then update the board.

If it fails, find the step that failed and whether the migration ran, before anything else:

- **Image pull, "denied":** the server's registry login has lapsed. The owner renews it (first provisioning step 7 in the runbook), then rerun the failed job.
- **The server could not be reached:** rerun the failed job once.
- **After a contract migration:** there is no automatic rollback (AR-28). Fix forward, or restore the dump.
