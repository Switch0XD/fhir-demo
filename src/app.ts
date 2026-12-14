import express, { type NextFunction, type Request, type Response } from "express";
import { randomUUID } from "node:crypto";

type Resource = { resourceType: string; id?: string; meta?: { versionId: string; lastUpdated: string } } & Record<string, any>;

const FHIR_JSON = "application/fhir+json; charset=utf-8";
const GENDERS = ["male", "female", "other", "unknown"];
const OBS_STATUS = ["registered", "preliminary", "final", "amended", "corrected", "cancelled", "entered-in-error", "unknown"];

// FHIR errors are OperationOutcome resources, not ad-hoc JSON.
class FhirError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

const outcome = (code: string, diagnostics: string) => ({
  resourceType: "OperationOutcome",
  issue: [{ severity: "error", code, diagnostics }],
});

function validate(r: Resource, type: "Patient" | "Observation", patients: Map<string, Resource>) {
  if (r.resourceType !== type) throw new FhirError(400, "invalid", `resourceType must be ${type}`);
  if (type === "Patient") {
    if (r.gender !== undefined && !GENDERS.includes(r.gender)) throw new FhirError(422, "value", `gender must be one of ${GENDERS.join(", ")}`);
    if (r.birthDate !== undefined && !/^\d{4}(-\d{2}(-\d{2})?)?$/.test(r.birthDate)) throw new FhirError(422, "value", "birthDate must be YYYY, YYYY-MM or YYYY-MM-DD");
    if (r.name !== undefined && !Array.isArray(r.name)) throw new FhirError(422, "structure", "name must be an array of HumanName");
  } else {
    if (!OBS_STATUS.includes(r.status)) throw new FhirError(422, "required", `status is required, one of ${OBS_STATUS.join(", ")}`);
    if (!r.code?.coding?.length && !r.code?.text) throw new FhirError(422, "required", "code (CodeableConcept) is required");
    const ref: unknown = r.subject?.reference;
    const m = typeof ref === "string" ? /^Patient\/([A-Za-z0-9\-.]+)$/.exec(ref) : null;
    if (!m) throw new FhirError(422, "required", "subject.reference must look like Patient/{id}");
    if (!patients.has(m[1])) throw new FhirError(422, "not-found", `referenced ${ref} does not exist`);
  }
}

export function createApp() {
  const db: Record<"Patient" | "Observation", Map<string, Resource>> = { Patient: new Map(), Observation: new Map() };
  const app = express();
  app.use(express.json({ type: ["application/json", "application/fhir+json"], limit: "1mb" }));
  app.use((_req, res, next) => {
    // res.json would override this, so send() is used below via fhir().
    res.type(FHIR_JSON);
    next();
  });
  const fhir = (res: Response, status: number, body: unknown) => res.status(status).send(JSON.stringify(body));

  app.get("/metadata", (_req, res) =>
    fhir(res, 200, {
      resourceType: "CapabilityStatement",
      status: "active",
      date: new Date().toISOString(),
      kind: "instance",
      fhirVersion: "4.0.1",
      format: ["json"],
      rest: [
        {
          mode: "server",
          resource: [
            { type: "Patient", interaction: [{ code: "create" }, { code: "read" }, { code: "search-type" }], searchParam: [{ name: "family", type: "string" }, { name: "birthdate", type: "date" }] },
            { type: "Observation", interaction: [{ code: "create" }, { code: "read" }, { code: "search-type" }], searchParam: [{ name: "patient", type: "reference" }, { name: "code", type: "token" }] },
          ],
        },
      ],
    }),
  );

  for (const type of ["Patient", "Observation"] as const) {
    const store = db[type];

    app.post(`/${type}`, (req, res) => {
      const body = req.body as Resource;
      validate(body, type, db.Patient);
      const id = randomUUID();
      const saved: Resource = { ...body, id, meta: { versionId: "1", lastUpdated: new Date().toISOString() } };
      store.set(id, saved);
      res.setHeader("Location", `/${type}/${id}`);
      fhir(res, 201, saved);
    });

    app.get(`/${type}/:id`, (req, res) => {
      const found = store.get(req.params.id);
      if (!found) throw new FhirError(404, "not-found", `${type}/${req.params.id} not found`);
      fhir(res, 200, found);
    });

    app.get(`/${type}`, (req, res) => {
      const q = req.query as Record<string, string>;
      let items = [...store.values()];
      if (type === "Patient") {
        if (q.family) items = items.filter((p) => p.name?.some((n: any) => n.family?.toLowerCase() === q.family.toLowerCase()));
        if (q.birthdate) items = items.filter((p) => p.birthDate === q.birthdate);
      } else {
        if (q.patient) items = items.filter((o) => o.subject?.reference === `Patient/${q.patient}`);
        // token search: "code" or "system|code"
        if (q.code) {
          const [sys, code] = q.code.includes("|") ? q.code.split("|") : [undefined, q.code];
          items = items.filter((o) => o.code?.coding?.some((c: any) => c.code === code && (sys === undefined || c.system === sys)));
        }
      }
      fhir(res, 200, {
        resourceType: "Bundle",
        type: "searchset",
        total: items.length,
        entry: items.map((resource) => ({ fullUrl: `/${type}/${resource.id}`, resource })),
      });
    });
  }

  app.use((_req, _res, next) => next(new FhirError(404, "not-found", "unknown endpoint")));
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof FhirError) return fhir(res, err.status, outcome(err.code, err.message));
    if (err?.type === "entity.parse.failed") return fhir(res, 400, outcome("structure", "request body is not valid JSON"));
    console.error(err);
    fhir(res, 500, outcome("exception", "internal error"));
  });

  return app;
}
