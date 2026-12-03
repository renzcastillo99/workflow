#!/usr/bin/env bash
# Runs the migrations + security tests against a throw-away local Postgres database.
# usage: sudo ./run_tests.sh      (needs a local PostgreSQL server running)
set -euo pipefail
cd "$(dirname "$0")"
DB=tracker_test
PSQL="psql -X -q -v ON_ERROR_STOP=1 -d $DB"
su postgres -c "psql -X -q -c 'drop database if exists $DB' -c 'create database $DB'"
for f in 00_local_stubs.sql ../migrations/0001_schema.sql ../migrations/0002_seed_projects.sql ../migrations/0003_import_tracker.sql rls_test.sql; do
  echo "== $f"
  su postgres -c "$PSQL -f $(pwd)/$f"
done
su postgres -c "psql -X -d $DB -tAc \"select count(*) || ' checks passed' from test_results where ok\""
