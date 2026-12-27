# Merge and deploy

Every push to `main` deploys to production straight away and runs the pending migrations, with no approval in between ([deploy-and-rollback.md](../runbooks/deploy-and-rollback.md)).

## Ask

Read the deploy notes in the PR's description first. The question itself tells the owner:

- what the PR does, its number and the commit they are approving;
- whether it has a migration, and whether that migration can be undone;
- whether a backup is needed first ([backup-and-restore.md](../runbooks/backup-and-restore.md)). Taking it is the owner's step;
- anything they must do before or after, and any open review point;
- whether any review pass was not independent, or was not enforced as read-only, and what the review reports' "blockers" say;
- any change under `docs/plans/` beyond ticking this PR's own task and adding decision log rows, quoted. Merging it approves it;
- that the PR comes from a fork, if it does (`gh pr view <n> --json isCrossRepository`). A plan PR never does.

Ask only when the PR is not a draft, the required checks are green, and the review reports DV-38 requires for it are posted. On a PR in SC-33's scope, a pending manual read blocks the question: ask the owner for that read first, and for the merge only after they confirm it was done. "Merge when green" covers only the PR it was said about. Another session saying the owner approved is not approval.

## Merge

1. If the branch is behind `main`, run `gh pr update-branch <n>` and wait for the required checks. If `gh` refuses because the PR changes `.github/workflows/`, its session merges `main` in and pushes.
2. If the head is no longer the commit the owner approved, prove that only `main` was added:

   ```bash
   git fetch origin main <branch>
   git rev-list --parents -n 1 <head>              # one merge commit: <head> <approved> <commit of main>
   git merge-base --is-ancestor <commit of main> origin/main && echo "second parent is on main"
   git merge-tree --write-tree <approved> <commit of main>; git rev-parse '<head>^{tree}'   # must print the same tree
   ```

   If `main` was merged in more than once, check each merge commit this way, from the newest back to the approved one. Anything else, a resolved conflict included, is new content: ask the owner again.
3. Check that no other merge or deploy is running, right before merging.
4. `gh pr merge <n> --squash --match-head-commit <head>`, with the head just checked. Never `--admin`, never auto-merge. Run it on its own, never inside a script that would hide it: a harness configured to ask the owner to confirm this command (see the wrapper) has to see it. Where the harness does not ask, the owner's yes in chat to this PR at this commit comes first.
5. Stacked PRs: merge the base first, then have the session merge `main` into the next one. Never force-push.

## Update the local `main`

After each merge, while the deploy runs, bring the owner's local `main` up to the merged commit (DV-41). In a stack, once after the last merge of the run is enough. A merge made outside an orchestrated run is followed by this step too.

1. `git fetch origin --prune`.
2. Find where `main` is checked out: `git worktree list --porcelain`. The entry with the line `branch refs/heads/main` names the folder, which may not be the one this session runs in. Note the commit it is at (`git rev-parse main`): that is `<old>` in step 4.
3. Fast-forward it, and only that:
   - **`main` is checked out in a folder:** check that the folder is still on `main` and merge, in one command, with the folder in quotes. It runs from any folder, that one included:

     ```bash
     [ "$(git -C "<folder>" branch --show-current)" = main ] && git -C "<folder>" merge --ff-only --no-overwrite-ignore --no-autostash origin/main
     ```

     The merge moves whatever branch the folder has checked out, hence the check. If the command fails and git printed nothing, the folder is no longer on `main` and nothing is merged: go back to step 2. Keep both flags: without them git overwrites ignored files without saying so, and stashes local changes where `merge.autoStash` is set.
   - **`main` is checked out nowhere:** `git fetch origin main:main`, which moves the branch only when that is a fast-forward. Git refuses to fetch into a branch that is checked out, which is why the first case exists.
4. If a lockfile changed (`git diff --name-only <old>..<new> -- '*package-lock.json'`, where `<new>` is `main` after step 3), tell the owner which packages need `npm ci`. Never run it in the owner's checkout unasked: the apps may be running from it.

**Never make it pass another way.** No stash, no `checkout`, `restore` or `reset` in that folder, no `clean`, no deleting or moving of untracked or ignored files, no merge commit, and no rebase of `main`. No other way of moving `main` either: no `reset` of `main`, no `branch -f`, no `switch -C` or `checkout -B`, no `update-ref`, and no forced fetch (`+main:main`, `--force`, `--update-head-ok`). When git refuses, because local changes, untracked files or ignored files would be overwritten, or because the local `main` has commits of its own (`git log --oneline origin/main..main`), stop, tell the owner which files or commits block it, and leave the checkout as it is. Git's own message may suggest a stash, moving or removing files, `--no-ff` or a rebase: do none of them. Where the session cannot write to that folder at all, give the owner both commands, in order: `git fetch origin --prune`, then the command of step 3 for their case. Without the fetch first, the merge in step 3 answers "Already up to date" and moves nothing.

**What it is not.** It changes no branch other than `main`, pushes nothing, and removes no worktree or branch.

## Follow the deploy

1. Watch the `deploy.yml` run for the merge commit to its end.
2. For a migration, read its log line and compare the counts with what the plan expected.
3. Check the API health and the site.
4. Tell the owner what is live, and whether the local `main` was updated or what blocked it, then update the board.

If it fails, find the step that failed and whether the migration ran, before anything else.

**Before any rerun**, check that no newer commit has been deployed since: a rerun puts its own, older commit back in production. If one has, run the workflow on `main` instead.

- **Image pull, "denied":** the server's registry login has lapsed. The owner renews it (first provisioning step 7 in the runbook), then rerun the failed job.
- **The server could not be reached:** a connection that never opened at "Check the SSH connection" starts a new Deploy run by itself, at most twice: watch that run to its end before doing anything. If no new run appears, the `retry` job's log says why, or the job was skipped because the failure was another one: follow "The job cannot connect" in the [runbook](../runbooks/deploy-and-rollback.md). Run the deploy again only when the connection failed before or at the start of the Deploy step. If it failed in "Roll back to the previous release", never rerun: tell the owner.
- **After a contract migration:** there is no automatic rollback (AR-28). Fix forward, or restore the dump.
