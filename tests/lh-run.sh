#!/bin/sh
# Lighthouse (mobile) on the live site. Needs Chrome; set CHROME_PATH if it is not found.
# Usage: sh lh-run.sh <prefix> <runs>  -> out/lh-<prefix>-1..N.json and a one-line summary each
cd "$(dirname "$0")" || exit 1
mkdir -p out
for i in $(seq 1 "${2:-1}"); do
  npx --yes lighthouse "https://ahmedalsoufi14-4r4s.github.io/TaskManager-app/" --quiet --output=json \
    --output-path="out/lh-$1-$i.json" --chrome-flags="--headless=new" --form-factor=mobile \
    --only-categories=performance,accessibility,best-practices,seo > /dev/null 2>&1
  node -e "const r=require('./out/lh-$1-$i.json');const a=r.audits;console.log('$1-$i perf',r.categories.performance.score,'a11y',r.categories.accessibility.score,'bp',r.categories['best-practices'].score,'seo',r.categories.seo.score,'FCP',a['first-contentful-paint'].numericValue|0,'LCP',a['largest-contentful-paint'].numericValue|0,'TBT',a['total-blocking-time'].numericValue|0,'CLS',a['cumulative-layout-shift'].numericValue,'SI',a['speed-index'].numericValue|0)"
done
