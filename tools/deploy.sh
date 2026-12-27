#!/bin/sh
# Construit le jeu et publie dist/ sur la branche gh-pages (GitHub Pages)
set -e
cd "$(dirname "$0")/.."
npm run build
touch dist/.nojekyll
export GIT_INDEX_FILE="$(mktemp -u)"
git --work-tree=dist add -A .
commit=$(git commit-tree "$(git write-tree)" -m "Publication de $(git rev-parse --short HEAD)")
rm -f "$GIT_INDEX_FILE"
git push -f origin "$commit:refs/heads/gh-pages"
