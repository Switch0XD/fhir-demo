import test from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.js";

async function start() {
  const server = createApp().listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
    return { res, json: (await res.json()) as any };
  };
  return { call, close: () => server.close() };
}

const patient = { resourceType: "Patient", name: [{ family: "Sharma", given: ["Asha"] }], gender: "female", birthDate: "1990-04-12" };
const obs = (ref: string) => ({
  resourceType: "Observation",
  status: "final",
  code: { coding: [{ system: "http://loinc.org", code: "8867-4", display: "Heart rate" }] },
  subject: { reference: ref },
  valueQuantity: { value: 72, unit: "beats/minute" },
});

test("patient + observation lifecycle, search, and errors", async (t) => {
  const { call, close } = await start();
  t.after(close);

  const meta = await call("GET", "/metadata");
  assert.equal(meta.json.resourceType, "CapabilityStatement");
  assert.equal(meta.json.fhirVersion, "4.0.1");

  const created = await call("POST", "/Patient", patient);
  assert.equal(created.res.status, 201);
  assert.match(created.res.headers.get("content-type")!, /fhir\+json/);
  assert.equal(created.res.headers.get("location"), `/Patient/${created.json.id}`);
  assert.equal(created.json.meta.versionId, "1");

  const read = await call("GET", `/Patient/${created.json.id}`);
  assert.equal(read.json.name[0].family, "Sharma");

  const o = await call("POST", "/Observation", obs(`Patient/${created.json.id}`));
  assert.equal(o.res.status, 201);

  const byFamily = await call("GET", "/Patient?family=sharma");
  assert.equal(byFamily.json.total, 1);
  assert.equal((await call("GET", "/Patient?family=nobody")).json.total, 0);
  assert.equal((await call("GET", `/Observation?patient=${created.json.id}&code=http://loinc.org|8867-4`)).json.total, 1);
  assert.equal((await call("GET", `/Observation?code=other`)).json.total, 0);

  // validation failures come back as OperationOutcome
  const badGender = await call("POST", "/Patient", { ...patient, gender: "x" });
  assert.equal(badGender.res.status, 422);
  assert.equal(badGender.json.resourceType, "OperationOutcome");
  assert.equal((await call("POST", "/Patient", { ...patient, birthDate: "12/04/1990" })).res.status, 422);
  assert.equal((await call("POST", "/Patient", { ...patient, resourceType: "Observation" })).res.status, 400);
  assert.equal((await call("POST", "/Observation", obs("Patient/missing"))).res.status, 422);
  assert.equal((await call("POST", "/Observation", { ...obs("Patient/x"), status: "bogus" })).res.status, 422);
  assert.equal((await call("POST", "/Observation", obs("Device/1"))).res.status, 422);
  assert.equal((await call("GET", "/Patient/nope")).res.status, 404);
  assert.equal((await call("POST", "/Patient", "{not json")).res.status, 400);
});
