#!/usr/bin/env sh
# Prints the next Android build number (versionCode) of the Fleetora driver app (OD-223).
#
# The build number is a positive whole number that only goes up. Google Play
# refuses a value it has seen before and anything above 2100000000.
# Pass the last released build number; the script prints that number plus one.
# The version name (semver, for example 1.2.0) stays in apps/driver_app/pubspec.yaml.
#
#   tools/driver_version.sh 41      # prints 42
#   flutter build apk --flavor prod --build-number "$(tools/driver_version.sh 41)"
set -eu

max=2100000000
current="${1:-}"
case "$current" in
  0) ;;
  [1-9]|[1-9][0-9]|[1-9][0-9][0-9]|[1-9][0-9][0-9][0-9]*)
    case "$current" in
      *[!0-9]*) echo "Build number must be a whole number from 0, got '$current'." >&2; exit 2 ;;
    esac
    if [ "${#current}" -gt 10 ]; then
      echo "Build number must be a whole number from 0, got '$current'." >&2; exit 2
    fi
    ;;
  *) echo "Build number must be a whole number from 0, got '$current'." >&2; exit 2 ;;
esac

next=$((current + 1))
if [ "$next" -gt "$max" ]; then
  echo "The next build number $next is above the Google Play limit $max." >&2
  exit 2
fi
echo "$next"
