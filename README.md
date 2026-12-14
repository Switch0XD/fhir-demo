# fhir-demo

A small HL7 FHIR R4 REST API in Node.js / TypeScript (Express). It covers the core FHIR server behaviours: `Patient` and `Observation` create, read and search, a `CapabilityStatement`, `Bundle` search results, and `OperationOutcome` errors.

## Run

```bash
npm install
npm start          # http://127.0.0.1:3100
npm test           # end-to-end tests (node:test)
npm run typecheck
```

## Endpoints

| Method | Path | Notes |
|---|---|---|
| GET | `/metadata` | CapabilityStatement (FHIR 4.0.1) |
| POST | `/Patient` | 201 + `Location`, `meta.versionId`/`lastUpdated` |
| GET | `/Patient/:id` | 404 returns an `OperationOutcome` |
| GET | `/Patient?family=&birthdate=` | `Bundle` of type `searchset` |
| POST | `/Observation` | `subject.reference` must point to an existing `Patient/{id}` |
| GET | `/Observation/:id` | |
| GET | `/Observation?patient=&code=` | `code` accepts `system\|code` token syntax |

## Try it

```bash
curl -s -X POST localhost:3100/Patient -H 'content-type: application/json' \
  -d '{"resourceType":"Patient","name":[{"family":"Sharma","given":["Asha"]}],"gender":"female","birthDate":"1990-04-12"}'
```

## Validation

Basic checks: resourceType, `gender` and `birthDate` format on Patient; `status`, `code` and a resolvable `subject` on Observation. Failures return `422` with an `OperationOutcome`.

## Limits (deliberate)

- In-memory storage, so data resets on restart. Swap the `Map`s in `src/app.ts` for MongoDB or Postgres.
- No auth. A production server needs OAuth2 / SMART on FHIR scopes and per-tenant isolation.
- No update, delete, history or `_include`.
- Validation is hand-written for two resources, not full profile validation (use the HL7 FHIR Validator for that).
