# ATS Endpoint Probe Checklist

Use compact, read-only requests (`xh` or `curl -sS`) to verify an ATS token, tenant, site, or search path before enabling a company in `data/companies.json`.

> **Warning:** Never fetch `?content=true` on large Greenhouse boards (e.g. Anduril exceeds 47 MB and trips the 12 MB streaming cap in `src/adapters/http/client.ts`). Probe without `?content=true` first.

## Greenhouse

```bash
curl -sS "https://boards-api.greenhouse.io/v1/boards/{token}/jobs" | head -c 500
```

## Ashby

```bash
curl -sS "https://api.ashbyhq.com/posting-api/job-board/{name}?includeCompensation=true" | head -c 500
```

## Lever

```bash
curl -sS "https://api.lever.co/v0/postings/{site}?mode=json" | head -c 500
```

## Workday

```bash
curl -sS -X POST "https://{host}/wday/cxs/{tenant}/{site}/jobs" \
  -H "Content-Type: application/json" \
  -d '{"appliedFacets":{},"limit":5,"offset":0,"searchText":""}' | head -c 500
```

## Oracle HCM

```bash
curl -sS "https://{host}/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList.secondaryLocations&finder=findReqs;siteNumber={siteNumber},limit=5,offset=0" | head -c 500
```

## Phenom

```bash
curl -sS -X POST "{origin}/widgets" \
  -H "Content-Type: application/json" \
  -d '{"lang":"en_global","deviceType":"desktop","country":"global","pageName":"search-results","ddoKey":"refineSearch","from":0,"jobs":true,"counts":true,"size":5,"pageId":"page11","siteType":"external","keywords":"","global":true}' | head -c 500
```

## Eightfold

```bash
curl -sS "{origin}/api/pcsx/search?domain={domain}&query=&location=United%20States&start=0&sort_by=timestamp" | head -c 500
```

## SAP SuccessFactors (RMK)

```bash
curl -sS -L "{origin}/search/?q=&startrow=0" | head -c 500
```

## Radancy / TalentBrew

```bash
curl -sS -L "{origin}/en/search-jobs?p=1" | head -c 500
```

## iCIMS

```bash
curl -sS -L "{origin}/jobs/search?in_iframe=1&pr=0" | head -c 500
```
