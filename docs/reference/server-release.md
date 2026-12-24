# Releasing the server, and going back to stock

Cal's server runs an image built from `main`, tagged with its commit. Its address, compose file and exact commands are in the
private hailey repo, `server/uluru/immich/fork-release.md`.

## Release
1. **Check for migrations** the live server hasn't run: a new one breaks the way back to stock.
2. **Rehearse** a change to stored data on a restored copy of the database, the way back included.
3. **Build** on the Mac, from a clean export of the commit. Server and Mac are both `arm64`.
   ```sh
   SHA=$(git rev-parse origin/main); SRC=$(mktemp -d)
   git archive $SHA | tar -x -C $SRC
   docker build -f $SRC/server/Dockerfile --build-arg BUILD_SOURCE_COMMIT=$SHA -t immich-server-fork:$SHA $SRC
   ```
   Hold `/tmp/immich-docker-build.lock` while it builds: one Docker build at a time.
4. **Copy** it with `docker save | gzip`, `rsync` and `docker load`. There is no registry.
5. **App first**, when the server will send something an older app can't read.
6. **Stop the server, dump the database, switch the image, start.** Expect about three minutes offline.
7. **Check** that `/api/server/about` gives the new commit, then photos, search, faces, an upload and the job queues. The first search is
   slow while the search model loads.

## Go back to an earlier fork image
Put the old tag back in the compose file and start it, if no migration was added in between.

## Go back to stock v4.0.0
Stock can't read `collection` memories and refuses to start on migrations it doesn't know. With the server stopped:
1. If the live server ever ran a migration that v4.0.0 lacks, undo it with its `down` step and delete its row from `kysely_migrations`.
   The fork avoids migrations so that this stays unnecessary.
2. Remove the cards and what was remembered about them:
   ```sql
   BEGIN;
   DELETE FROM memory WHERE type = 'collection';
   DELETE FROM system_metadata WHERE key IN ('memories-history', 'memories-next-draw');
   DELETE FROM memory WHERE type = 'on_this_day' AND NOT "isSaved"
     AND "showAt" >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
   DELETE FROM memory WHERE type = 'birthday' AND NOT "isSaved"
     AND "memoryAt" >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
   UPDATE system_metadata SET value = jsonb_set(value, '{lastOnThisDayDate}',
     to_jsonb(to_char((now() AT TIME ZONE 'UTC')::date - 1, 'YYYY-MM-DD"T"00:00:00.000"Z"')))
     WHERE key = 'memories-state';
   COMMIT;
   ```
   Saved cards go too. Without the last line, stock makes no cards for the days the fork already covered.
3. Start the stock image. The app can stay as it is.

Rehearsed twice on a copy, without migrations.
